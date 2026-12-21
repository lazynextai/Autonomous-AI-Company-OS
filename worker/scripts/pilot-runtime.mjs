// Local fixtures only. Never load .env, wrangler.toml or live bindings.
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

export const roles = {
  operator: "DELIVERY_OPERATOR_TOKEN",
  reviewer: "DELIVERY_REVIEWER_TOKEN",
  browser: "DELIVERY_BROWSER_TOKEN",
  receiver: "DELIVERY_RECEIPT_TOKEN",
};
const generated = () => randomBytes(32).toString("hex");
const scripts = {};
export async function pilot(settings = {}, { seed, database = "isolated-fixture" } = {}) {
  const bindings = {
    DELIVERY_MODE: "fixture",
    DELIVERY_SPACE: "agency-a",
    DELIVERY_WINDOW_SECONDS: "1",
    DELIVERY_PREVIEW_ORIGIN: "http://127.0.0.1:39901",
    DELIVERY_DESTINATION: "qa-list",
    DELIVERY_REVIEWER: "review-1",
    DELIVERY_RUN_LIMIT: "20",
    ...Object.fromEntries(Object.values(roles).map((k) => [k, generated()])),
    ...settings,
  };
  return instance({
    bindings,
    seed,
    database,
    kind: "delivery",
    binding: "DELIVERY_DB",
    schemaPath: "../../db/delivery/001_pilot.sql",
    keys: roles,
    prefix: "/delivery/",
  });
}

export const inboxRoles = {
  writer: "TEST_INBOX_WRITE_TOKEN",
  reader: "TEST_INBOX_READ_TOKEN",
  eraser: "TEST_INBOX_ERASE_TOKEN",
};
export async function inbox(settings = {}) {
  const bindings = {
    TEST_INBOX_DAYS: "1",
    ...Object.fromEntries(Object.values(inboxRoles).map((k) => [k, generated()])),
    ...settings,
  };
  return instance({
    bindings,
    database: "test-inbox",
    kind: "inbox",
    binding: "INBOX_DB",
    schemaPath: ["../../db/inbox/001_inbox.sql", "../../db/inbox/002_closed_traces.sql", "../../db/inbox/003_recipient_check.sql",
      "../../db/inbox/004_retry_conflicts.sql"],
    keys: inboxRoles,
    prefix: "/",
  });
}

export async function starter(settings = {}, { seed } = {}) {
  const bindings = {
    COMPANY_OWNER_TOKEN: generated(),
    COMPANY_INSTANCE: "demo-studio",
    COMPANY_NAME: "Demonstration Studio",
    COMPANY_SENDER: "team@demo.invalid",
    COMPANY_TEST_DESTINATION: "demo-inbox",
    COMPANY_API_ORIGIN: "https://api.demo.invalid",
    COMPANY_PRODUCT_ORIGIN: "https://product.demo.invalid",
    COMPANY_PLAN: "owner-review",
    COMPANY_MONTHLY_CAP_CENTS: "0",
    ...settings,
  };
  return instance({
    bindings,
    seed,
    database: "company-review",
    kind: "company",
    binding: "DB",
    schemaPath: "../../db/company/001_review.sql",
    keys: { owner: "COMPANY_OWNER_TOKEN" },
    prefix: "/",
  });
}

export async function preview(destination, settings = {}, options = {}) {
  const service =
    options.handler ??
    (async (request) => {
      if (request.url !== "https://inbox.invalid/records" || request.method !== "POST")
        throw Error("Unapproved test destination");
      return destination.mf.dispatchFetch(destination.url + "/records", {
        method: "POST",
        headers: request.headers,
        body: await request.arrayBuffer(),
      });
    });
  return instance({
    kind: "preview",
    prefix: "/",
    keys: {},
    bindings: {
      PREVIEW_MODE: "isolated-test",
      PREVIEW_BUILD: "build-101",
      PREVIEW_TEST_LIST: "qa-list",
      TEST_INBOX_WRITE_TOKEN: destination.bindings.TEST_INBOX_WRITE_TOKEN,
      ...settings,
    },
    services: { TEST_INBOX: service },
  });
}

async function instance({ bindings, seed, database, kind, binding, schemaPath, keys, prefix, services }) {
  if (!scripts[kind]) {
    const built = await build({
      entryPoints: [fileURLToPath(new URL("../src/" + kind + "-worker.ts", import.meta.url))],
      bundle: true,
      format: "esm",
      write: false,
      target: "es2022",
      platform: "browser",
    });
    scripts[kind] = built.outputFiles[0].text;
  }
  const storage = await mkdtemp(join(tmpdir(), "lazynext-delivery-"));
  let mf;
  const close = async () => {
    try {
      await mf?.dispose();
    } finally {
      await rm(storage, { force: true, recursive: true });
    }
  };
  try {
    mf = new Miniflare(
      convertV4MiniflareOptions({
        host: "127.0.0.1",
        port: 0,
        name: kind + "-fixture",
        modules: true,
        script: scripts[kind],
        resourcePersistencePath: join(storage, "resources"),
        isolatedResourcePersistencePath: join(storage, "isolated"),
        resourceTmpPath: join(storage, "tmp"),
        ...(kind === "company" ? { kvNamespaces: ["EPHEMERAL"] } : {}),
        compatibilityDate: "2025-10-01",
        bindings,
        ...(binding ? { d1Databases: { [binding]: database + "-" + generated().slice(0, 12) } } : {}),
        ...(services ? { serviceBindings: services } : {}),
        outboundService: () => new Response("No external services in the local rehearsal.", { status: 503 }),
      }),
    );
    let db;
    if (binding) {
      db = await mf.getD1Database(binding);
      const schema = (await Promise.all([].concat(schemaPath).map(path =>
        readFile(new URL(path, import.meta.url), "utf8")))).join("\n");
      for (const stmt of schema
        .replace(/^--.*$/gm, "")
        .split(/;(?=\s*(?:CREATE|$))/)
        .map((x) => x.trim())
        .filter(Boolean)) {
        await db.prepare(stmt).run();
      }
      if (seed) await seed(db);
    }
    const url = (await mf.ready).origin;
    return {
      url,
      mf,
      db,
      bindings,
      close,
      request(role, path, data, overrides = {}) {
        const token = bindings[keys[role]] ?? "invalid";
        return mf.dispatchFetch(url + prefix + path, {
          method: data === undefined ? "GET" : "POST",
          headers: { authorization: "Bearer " + token, "content-type": "application/json" },
          body: data === undefined ? undefined : JSON.stringify(data),
          ...overrides,
        });
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
