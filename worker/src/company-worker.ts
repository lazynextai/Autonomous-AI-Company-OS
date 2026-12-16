/**
 * Optional private owner installation. Only the existing templates, validation,
 * selection and read-back are reachable. No cron, queue, outbound, SQL, secret
 * access, hosted users or billing routes. Uses separate storage from the OS.
 */
import { TEMPLATE_PACKS } from "./templates";
import { activateManifest, latestManifest, validateAndStoreManifest } from "./manifests";
import { authenticate, body } from "./delivery/http";
import { Invalid, requireThat } from "./delivery/model";

interface ReviewEnv {
  DB: D1Database;
  EPHEMERAL: KVNamespace;
  COMPANY_OWNER_TOKEN: string;
  COMPANY_INSTANCE: string;
  COMPANY_NAME: string;
  COMPANY_SENDER: string;
  COMPANY_PRODUCT_ORIGIN: string;
  COMPANY_API_ORIGIN: string;
  COMPANY_TEST_DESTINATION: string;
  COMPANY_PLAN: string;
  COMPANY_MONTHLY_CAP_CENTS: string;
}
type Binding = { identity: string; configuration_hash: string; approved_at: string };
const reply = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
  });
const validOrigin = (v: string) => {
  try {
    const u = new URL(v);
    return u.protocol === "https:" && v === u.origin && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(u.hostname);
  } catch {
    return false;
  }
};
const tag = (v: string) => typeof v === "string" && /^[A-Za-z][A-Za-z0-9_-]{1,47}$/.test(v);
const hash = async (v: unknown) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(v)))),
  )
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");

function identity(env: ReviewEnv) {
  const invalid = "Check the private company settings before continuing.";
  requireThat(tag(env.COMPANY_INSTANCE) && tag(env.COMPANY_TEST_DESTINATION), invalid, 503);
  requireThat(
    typeof env.COMPANY_NAME === "string" &&
      env.COMPANY_NAME.trim() === env.COMPANY_NAME &&
      /^[^\u0000-\u001f\u007f<>]{1,80}$/.test(env.COMPANY_NAME),
    invalid,
    503,
  );
  requireThat(
    typeof env.COMPANY_SENDER === "string" &&
      env.COMPANY_SENDER.length <= 160 &&
      /^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(env.COMPANY_SENDER),
    invalid,
    503,
  );
  requireThat(validOrigin(env.COMPANY_API_ORIGIN) && validOrigin(env.COMPANY_PRODUCT_ORIGIN), invalid, 503);
  requireThat(
    env.COMPANY_PLAN === "owner-review" && /^(0|[1-9][0-9]{0,7})$/.test(env.COMPANY_MONTHLY_CAP_CENTS),
    invalid,
    503,
  );
  return {
    instance: env.COMPANY_INSTANCE,
    name: env.COMPANY_NAME,
    sender: env.COMPANY_SENDER,
    product: env.COMPANY_PRODUCT_ORIGIN,
    api: env.COMPANY_API_ORIGIN,
    proposed_destination: env.COMPANY_TEST_DESTINATION,
    plan: env.COMPANY_PLAN,
    planning_cap_usd_cents: Number(env.COMPANY_MONTHLY_CAP_CENTS),
  };
}
async function checked(env: ReviewEnv) {
  const configuration = identity(env);
  const digest = await hash(configuration);
  const bound = await env.DB.prepare(
    "SELECT identity, configuration_hash, approved_at FROM review_installation WHERE slot=1",
  ).first<Binding>();
  requireThat(
    !bound || (bound.identity === configuration.instance && bound.configuration_hash === digest),
    "This database belongs to a different setup. Restore the reviewed settings or provision an isolated copy.",
    409,
  );
  return { configuration, digest, bound };
}

async function handle(req: Request, env: ReviewEnv) {
  requireThat(
    env.DB && env.EPHEMERAL && /^[a-f0-9]{64}$/.test(env.COMPANY_OWNER_TOKEN),
    "A separate private owner deployment is required.",
    503,
  );
  authenticate(req, { owner: env.COMPANY_OWNER_TOKEN });
  const url = new URL(req.url);
  const read = req.method === "GET";
  requireThat(
    !url.search &&
      ((read && url.pathname === "/setup") ||
        (req.method === "POST" && ["/setup/confirm", "/setup/profile"].includes(url.pathname))),
    "Unknown owner review operation.",
    404,
  );
  const { configuration, digest, bound } = await checked(env);
  let requested: Record<string, unknown> | undefined;
  if (!read) {
    const request = await body(req);
    requireThat(
      request.instance === configuration.instance && request.configuration_hash === digest,
      "Review the current installation reference first.",
      409,
    );
    if (url.pathname === "/setup/confirm") {
      requireThat(Object.keys(request).length === 2, "Confirm only the displayed settings.");
      if (!bound) {
        // Refuse a company database or a previously populated profile store.
        const other = await env.DB.prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('company_brain','company_manifests','delivery_events','test_records','api_keys','task_log') LIMIT 1",
        ).first();
        requireThat(!other, "A dedicated empty review database is required.", 409);
        await env.DB.prepare(
          "INSERT OR IGNORE INTO review_installation(slot, identity, configuration_hash) VALUES(1,?,?)",
        )
          .bind(configuration.instance, digest)
          .run();
      }
    } else {
      requireThat(
        bound && Object.keys(request).length === 4,
        "Confirm settings and choose only a starter profile first.",
        409,
      );
      const pack = TEMPLATE_PACKS.find((p) => p.name === request.name && p.version === request.version);
      requireThat(pack, "Select an exact starter name and version.", 400);
      requested = pack;
      const stored = await validateAndStoreManifest(env, pack);
      requireThat(
        stored.ok && (await stored.json<{ ok: boolean }>()).ok,
        "Starter version conflicts with stored content.",
        409,
      );
      const changed = await activateManifest(env, { name: pack.name, version: pack.version });
      requireThat(changed.ok, "Could not select the starter version.", 409);
    }
  }
  const confirmed = (await checked(env)).bound;
  let profile = null;
  if (confirmed) {
    const selected = await latestManifest(env);
    requireThat(selected.ok, "Profile is ambiguous. Review the installed versions.", 409);
    const { active } = await selected.json<{
      active: null | { name: string; version: number; body: string };
    }>();
    requireThat(
      active || !requested,
      "The selected profile is no longer active. Read the current settings.",
      409,
    );
    if (active) {
      const match = TEMPLATE_PACKS.find((p) => p.name === active.name && p.version === active.version);
      requireThat(
        match && JSON.stringify(match) === active.body,
        "Stored profile differs from the starter source. Review this upgrade.",
        409,
      );
      profile = {
        name: active.name,
        version: active.version,
        goals: match.goals,
        buyer: match.icp,
        source: "d1",
      };
      if (url.pathname === "/setup/profile") {
        requireThat(
          profile.name === requested?.name && profile.version === requested?.version,
          "A different profile was selected. Read the current settings.",
          409,
        );
      }
    }
  }
  return reply({
    configuration,
    configuration_hash: digest,
    confirmed_at: confirmed?.approved_at ?? null,
    available: TEMPLATE_PACKS.map((p) => ({ name: p.name, version: p.version, description: p.description })),
    profile,
    effective: {
      role: "owner",
      profile_selection: true,
      scheduled_work: false,
      connectors: [],
      billing: false,
      external_writes: false,
      client_data: false,
      delivery_access: false,
    },
    notice:
      "The budget is a planning input. Set provider limits separately. Profile selection grants no permission to operate.",
  });
}

export default {
  async fetch(req: Request, env: ReviewEnv): Promise<Response> {
    try {
      return await handle(req, env);
    } catch (err) {
      if (err instanceof Invalid)
        return reply({ error: err.status === 401 ? "Owner access is required." : err.message }, err.status);
      return reply({ error: "Could not verify this private installation." }, 503);
    }
  },
} satisfies ExportedHandler<ReviewEnv>;
