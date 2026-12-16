// Dodo Payments billing — checkout sessions + webhook handler.
// The founder permits sandbox transactions only. No live billing or e-signature requests.
import { Env, json, listAll, isRead } from "./gateway";
import { countExternalReports, countBySource } from "./scanprovenance";

const DODO_API_DEFAULT = "https://test.dodopayments.com";

// Standard Webhooks (Svix) verification for Dodo. The whsec_ secret is
// base64; the signed payload is `${webhook-id}.${webhook-timestamp}.${body}`.
async function verifyDodo(
  secret: string, id: string, ts: string, body: string, sigHeader: string,
): Promise<boolean> {
  const rawSecret = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  let keyBytes: Uint8Array;
  try {
    keyBytes = Uint8Array.from(atob(rawSecret), (c) => c.charCodeAt(0));
  } catch {
    keyBytes = new TextEncoder().encode(rawSecret);
  }
  if (!keyBytes.length) return false;
  const key = await crypto.subtle.importKey(
    "raw", keyBytes.buffer as ArrayBuffer, { name: "HMAC", hash: "SHA-256" }, false, ["verify"],
  );
  const message = new TextEncoder().encode(`${id}.${ts}.${body}`);
  // A delivery during key rotation can contain more than one signature.
  for (const entry of sigHeader.split(" ")) {
    const [version, encoded, extra] = entry.split(",");
    if (version !== "v1" || !encoded || extra !== undefined) continue;
    let signature: Uint8Array;
    try {
      signature = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    } catch {
      continue;
    }
    if (signature.length === 32 && await crypto.subtle.verify("HMAC", key, signature.buffer as ArrayBuffer, message)) return true;
  }
  return false;
}

async function dodoFetch(env: Env, path: string, body?: unknown, method = "POST"): Promise<Response> {
  const key = env.DODO_API_KEY;
  if (!key) return json({ error: "DODO_API_KEY not configured" }, 503);
  if (env.DODO_API_BASE && env.DODO_API_BASE !== DODO_API_DEFAULT) {
    return json({ error: "Only the test billing provider is permitted." }, 503);
  }
  const response = await fetch(`${DODO_API_DEFAULT}${path}`, {
    redirect: "manual",
    method,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${key}`,
    },
    ...(method === "GET" || method === "DELETE" ? {} : { body: JSON.stringify(body ?? {}) }),
  });
  if (response.status >= 300 && response.status < 400) {
    return json({ error: "The test billing provider returned an unexpected redirect." }, 502);
  }
  return response;
}

// POST /api/v1/billing/checkout — create a Dodo checkout for a plan.
// Admin-token protected (the dashboard proxies with the internal token).
// `subs:active` maps subscription_id → {p: plan, e: email}. The owner email
// rides along so license:<email> can reflect "still owns an active sub", not
// "the last event seen" — a customer cancelling one of two subs keeps access.
type SubEntry = { p: string; e?: string };
async function loadSubs(env: Env): Promise<Record<string, SubEntry>> {
  const raw = await env.EPHEMERAL.get("subs:active");
  const parsed = (raw ? JSON.parse(raw) : {}) as Record<string, SubEntry | string>;
  const subs: Record<string, SubEntry> = {};
  // Legacy values were bare plan strings — upgrade on read.
  for (const [k, v] of Object.entries(parsed)) subs[k] = typeof v === "string" ? { p: v } : v;
  return subs;
}
async function saveSubs(env: Env, subs: Record<string, SubEntry>): Promise<string> {
  await env.EPHEMERAL.put("subs:active", JSON.stringify(subs));
  const actives = Object.values(subs).map((s) => s.p);
  const name = actives.includes("pro") ? "pro" : (actives[0] ?? "Founder");
  await env.EPHEMERAL.put("plan", JSON.stringify({ name }));
  return name;
}
function ownedPlans(subs: Record<string, SubEntry>, email: string): string[] {
  return Object.values(subs).filter((s) => s.e === email).map((s) => s.p);
}

// Reconcile KV billing state against Dodo's live subscription list. Runs in
// the daily sweep and repairs drift from delayed or dropped webhooks in both
// directions: active subs get their license stamped, subs no longer active
// are removed from subs:active and their licenses downgraded. Idempotent —
// mirrors exactly what the webhook handler writes.
export async function reconcileBilling(env: Env): Promise<{ active: number; repaired: string[] }> {
  const r = await dodoFetch(env, "/subscriptions?status=active&limit=100", undefined, "GET");
  if (!r.ok) return { active: -1, repaired: ["subscription list failed"] };
  const d = (await r.json()) as {
    items?: { subscription_id?: string; customer?: { email?: string }; metadata?: { plan?: string; trial?: string } }[];
  };
  const live = new Map<string, { plan: string; email?: string; trial: boolean }>();
  for (const s of d.items ?? []) {
    const id = s.subscription_id;
    if (!id) continue;
    live.set(id, { plan: s.metadata?.plan ?? "pro", email: s.customer?.email?.toLowerCase(), trial: s.metadata?.trial === "1" });
  }
  const repaired: string[] = [];

  const subs = await loadSubs(env);
  for (const key of Object.keys(subs)) {
    if (!live.has(key)) { delete subs[key]; repaired.push(`removed stale ${key}`); }
  }
  const liveEmails = new Set<string>();
  for (const [id, s] of live) {
    if (subs[id]?.p !== s.plan || subs[id]?.e !== s.email) {
      subs[id] = { p: s.plan, e: s.email };
      repaired.push(`upserted ${id}`);
    }
    if (s.email) {
      liveEmails.add(s.email);
      const lic = await env.EPHEMERAL.get(`license:${s.email}`);
      if (lic !== s.plan) {
        await env.EPHEMERAL.put(`license:${s.email}`, s.plan, { expirationTtl: 31_536_000 });
        repaired.push(`license ${s.email}`);
      }
      if (s.trial && !(await env.EPHEMERAL.get(`trial:${s.email}`))) {
        await env.EPHEMERAL.put(`trial:${s.email}`, String(Date.now()), { expirationTtl: 31_536_000 });
        repaired.push(`trial ${s.email}`);
      }
      await env.EPHEMERAL.delete(`pastdue:${s.email}`);
    }
  }
  await saveSubs(env, subs);

  // Downgrade pro licenses whose subscription is no longer active.
  const licKeys = await listAll(env.EPHEMERAL, "license:");
  for (const k of licKeys) {
    const email = k.name.slice(8);
    const v = await env.EPHEMERAL.get(k.name);
    if (v && v !== "free" && !liveEmails.has(email)) {
      // Operator-issued licenses (dogfooding, internal tooling) carry a
      // license_keep:<email> marker so reconcile can't demand a Dodo sub
      // that will never exist — without it the canary would be downgraded
      // at the next sweep and the monitor would silently pause.
      if (await env.EPHEMERAL.get(`license_keep:${email}`)) continue;
      await env.EPHEMERAL.put(k.name, "free", { expirationTtl: 31_536_000 });
      await env.EPHEMERAL.delete(`trial:${email}`);
      repaired.push(`downgraded ${email}`);
    }
  }
  return { active: live.size, repaired };
}

export async function handleBilling(
  req: Request,
  env: Env,
  ctx: ExecutionContext,
  path: string,
): Promise<Response> {
  // Public webhook — Dodo calls this on payment events. Signature uses
  // Standard Webhooks: sign `${id}.${timestamp}.${body}` with the whsec_ secret.
  if (req.method === "POST" && path === "/api/v1/billing/webhook") {
    const secrets = [
      await env.EPHEMERAL.get("dodo:webhook_secret"),
      env.DODO_WEBHOOK_SECRET,
    ].filter((s): s is string => typeof s === "string" && !!s.trim());
    if (!secrets.length) return json({ error: "Test billing webhook unavailable" }, 503);

    const whId = req.headers.get("webhook-id") ?? "";
    const ts = req.headers.get("webhook-timestamp") ?? "";
    const signature = req.headers.get("webhook-signature") ?? "";
    // The timestamp belongs to this delivery attempt, including retries.
    if (!whId || whId.length > 200 || !signature || !/^\d+$/.test(ts) ||
        Math.abs(Math.floor(Date.now() / 1000) - Number(ts)) > 300) {
      return json({ error: "bad signature" }, 401);
    }
    const raw = await req.text();
    const results = await Promise.all(secrets.map(s => verifyDodo(s, whId, ts, raw, signature)));
    if (!results.some(Boolean)) return json({ error: "bad signature" }, 401);

    let evt: {
      type: string;
      data: { metadata?: { plan?: string; trial?: string }; subscription_id?: string; customer?: { email?: string } };
    };
    try {
      evt = JSON.parse(raw);
    } catch {
      return json({ error: "Invalid billing event" }, 400);
    }
    if (typeof evt?.type !== "string" || !evt.type.trim() || !evt.data ||
        typeof evt.data !== "object" || Array.isArray(evt.data) ||
        [evt.data.customer?.email, evt.data.metadata?.plan, evt.data.subscription_id]
          .some(value => value != null && typeof value !== "string")) {
      return json({ error: "Invalid billing event" }, 400);
    }
    const seenKey = `whseen:${whId}`;
    if (await env.EPHEMERAL.get(seenKey)) return json({ ok: true, deduped: true });
    const plan = evt.data.metadata?.plan;
    const email = evt.data.customer?.email?.toLowerCase();
    const type = evt.type;
    // Activate on payment/subscription success; downgrade to Founder on
    // cancellation/failure so the plan always reflects real billing state.
    const activate = type === "payment.succeeded" || type === "subscription.active" || type === "subscription.renewed";
    const downgrade = type === "subscription.cancelled" || type === "subscription.expired" || type === "subscription.on_hold" || type === "payment.failed";
    // Dunning: a renewal payment failed but Dodo is still retrying. Flag the
    // account without revoking access — on_hold/expired do the real downgrade.
    if (type === "subscription.past_due" && email) {
      await env.EPHEMERAL.put(`pastdue:${email}`, "1", { expirationTtl: 604_800 });
      await env.DB.prepare(
        "INSERT INTO bus_messages (channel, payload, created_at) VALUES ('billing.events', ?, datetime('now'))",
      ).bind(JSON.stringify({ type, plan, email, mode: "test" })).run();
    }
    // Keep sandbox trial state for diagnostics without sending reminders.
    if (email) {
      if (type === "subscription.active" && evt.data?.metadata?.trial === "1") {
        await env.EPHEMERAL.put(`trial:${email}`, String(Date.now()), { expirationTtl: 31_536_000 });
      } else if (type !== "subscription.active") {
        await env.EPHEMERAL.delete(`trial:${email}`);
      }
    }
    if (plan && (activate || downgrade)) {
      // `plan` must reflect "any active subscription", not "the last event
      // seen" — cancelling one sub must not downgrade the global plan while
      // another stays active. Track active subs by subscription_id (email
      // fallback for payloads that lack it) and derive the plan from the set.
      const subKey = evt.data.subscription_id ?? email ?? "unknown";
      const subs = await loadSubs(env);
      if (activate) subs[subKey] = { p: plan, e: email }; else delete subs[subKey];
      const name = await saveSubs(env, subs);
      // Product license: the buyer's email becomes their license key for the
      // product API (validated via license:<email> in KV). On downgrade the
      // license follows the email's remaining active subs — cancelling sub A
      // must not revoke access while the same email still pays for sub B.
      if (email) {
        const owned = ownedPlans(subs, email);
        const lic = activate ? plan : owned.includes("pro") ? "pro" : (owned[0] ?? "free");
        await env.EPHEMERAL.put(`license:${email}`, lic, { expirationTtl: 31_536_000 });
      }
      // Test events never request a signature or contact the simulated buyer.
      await env.DB.prepare(
        "INSERT INTO bus_messages (channel, payload, created_at) VALUES ('billing.events', ?, datetime('now'))",
      ).bind(JSON.stringify({ type, plan: name, from: plan, licensed: !!email, mode: "test" })).run();
    }
    // Record completion after the writes so a transient failure can be retried.
    await env.EPHEMERAL.put(seenKey, "1", { expirationTtl: 604_800 });
    return json({ ok: true });
  }

  // Register this worker's webhook URL with Dodo — internal token only.
  // Without this, sandbox events never reach /api/v1/billing/webhook.
  if (req.method === "POST" && path === "/api/v1/billing/webhooks") {
    const auth = req.headers.get("authorization") ?? "";
    if (!env.API_TOKEN || auth !== `Bearer ${env.API_TOKEN}`) return json({ error: "unauthorized" }, 401);
    const r = await dodoFetch(env, "/webhooks", {
      url: (env.COMPANY_API_ORIGIN ?? "https://ai-company.lazynext.com") + "/api/v1/billing/webhook",
      description: (env.COMPANY_NAME ?? "Lazynext") + " test billing",
      events: [
        "payment.succeeded", "payment.failed",
        "subscription.active", "subscription.renewed", "subscription.past_due",
        "subscription.cancelled", "subscription.expired", "subscription.on_hold",
      ],
      metadata: {},
    });
    const d = (await r.json()) as Record<string, unknown>;
    if (!r.ok) return json({ error: "webhook register failed", detail: d }, r.status === 404 ? 501 : 502);
    // Persist the new webhook's signing secret — Dodo rotates it per webhook,
    // so re-registering would otherwise silently
    // break verification until DODO_WEBHOOK_SECRET was manually updated.
    const secret = d.secret ?? d.webhook_secret;
    if (typeof secret === "string" && secret) {
      await env.EPHEMERAL.put("dodo:webhook_secret", secret);
    }
    return json({ ok: true, webhook: d });
  }

  // List registered Dodo webhooks — internal token only. Verifies the live
  // registration still points at this worker (silent drops = dead billing).
  if (isRead(req) && path === "/api/v1/billing/webhooks") {
    const auth = req.headers.get("authorization") ?? "";
    if (!env.API_TOKEN || auth !== `Bearer ${env.API_TOKEN}`) return json({ error: "unauthorized" }, 401);
    const r = await dodoFetch(env, "/webhooks", undefined, "GET");
    if (r.status === 503) return json({ error: "Test billing service unavailable" }, 503);
    const d = (await r.json()) as Record<string, unknown>;
    if (!r.ok) return json({ error: "webhook list failed", detail: d }, 502);
    return json({ ok: true, ...d });
  }

  // Delete a registered Dodo webhook — internal token only. Needed at the
  // live-mode flip (the test-mode endpoint must not keep receiving events)
  // and for removing duplicate/stale registrations. The KV-stored signing
  // secret is left alone: verification also accepts DODO_WEBHOOK_SECRET, and
  // any surviving webhook keeps working against it.
  if (req.method === "DELETE" && path.startsWith("/api/v1/billing/webhooks/")) {
    const auth = req.headers.get("authorization") ?? "";
    if (!env.API_TOKEN || auth !== `Bearer ${env.API_TOKEN}`) return json({ error: "unauthorized" }, 401);
    const id = path.slice("/api/v1/billing/webhooks/".length);
    if (!id || id.includes("/")) return json({ error: "webhook id required" }, 400);
    const r = await dodoFetch(env, `/webhooks/${encodeURIComponent(id)}`, undefined, "DELETE");
    if (!r.ok) {
      const body = (await r.text()).slice(0, 300);
      return json({ error: "webhook delete failed", detail: body }, r.status === 404 ? 404 : 502);
    }
    return json({ ok: true, deleted: id });
  }

  // Create a Dodo discount code — internal token only. The 402 funnel
  // promises leads "we'll send you a discount"; this is what makes that
  // real (recreate in live mode at the flip).
  if (req.method === "POST" && path === "/api/v1/billing/discounts") {
    const auth = req.headers.get("authorization") ?? "";
    if (!env.API_TOKEN || auth !== `Bearer ${env.API_TOKEN}`) return json({ error: "unauthorized" }, 401);
    const b = (await req.json()) as { code?: string; amount?: number; type?: string; name?: string; usage_limit?: number; expires_at?: string; restricted_to?: string[] };
    if (!b.code || !b.amount) return json({ error: "code and amount required" }, 400);
    const r = await dodoFetch(env, "/discounts", {
      code: b.code,
      type: b.type ?? "percentage",
      amount: b.amount,
      name: b.name ?? b.code,
      ...(b.usage_limit ? { usage_limit: b.usage_limit } : {}),
      ...(b.expires_at ? { expires_at: b.expires_at } : {}),
      ...(b.restricted_to ? { restricted_to: b.restricted_to } : {}),
    });
    const d = (await r.json()) as Record<string, unknown>;
    if (!r.ok) return json({ error: "discount create failed", detail: d }, 502);
    return json({ ok: true, discount: d });
  }

  // Update a Dodo discount — internal token only. NOTE: Dodo's `amount` for
  // type=percentage is in BASIS POINTS (2000 = 20%), verified live.
  if (req.method === "PATCH" && path === "/api/v1/billing/discounts") {
    const auth = req.headers.get("authorization") ?? "";
    if (!env.API_TOKEN || auth !== `Bearer ${env.API_TOKEN}`) return json({ error: "unauthorized" }, 401);
    const b = (await req.json()) as { discount_id?: string; code?: string; amount?: number; name?: string; usage_limit?: number; expires_at?: string };
    if (!b.discount_id) return json({ error: "discount_id required" }, 400);
    const { discount_id, ...fields } = b;
    const r = await dodoFetch(env, `/discounts/${discount_id}`, fields, "PATCH");
    const d = (await r.json()) as Record<string, unknown>;
    if (!r.ok) return json({ error: "discount update failed", detail: d }, 502);
    return json({ ok: true, discount: d });
  }

  // List Dodo discounts — internal token only (verify codes survived).
  if (isRead(req) && path === "/api/v1/billing/discounts") {
    const auth = req.headers.get("authorization") ?? "";
    if (!env.API_TOKEN || auth !== `Bearer ${env.API_TOKEN}`) return json({ error: "unauthorized" }, 401);
    const r = await dodoFetch(env, "/discounts", undefined, "GET");
    if (r.status === 503) return json({ error: "Test billing service unavailable" }, 503);
    const d = (await r.json()) as Record<string, unknown>;
    if (!r.ok) return json({ error: "discount list failed", detail: d }, 502);
    return json({ ok: true, ...d });
  }

  // Create a Dodo product — internal token only. Returns the product_id used
  // by /api/v1/billing/checkout and product workers' /checkout redirects.
  if (req.method === "POST" && path === "/api/v1/billing/products") {
    const auth = req.headers.get("authorization") ?? "";
    if (!env.API_TOKEN || auth !== `Bearer ${env.API_TOKEN}`) return json({ error: "unauthorized" }, 401);
    const b = (await req.json()) as { name?: string; description?: string; price_cents?: number; currency?: string; recurring?: boolean; trial_days?: number; period?: string };
    if (!b.name || !b.price_cents) return json({ error: "name and price_cents required" }, 400);
    const period = b.period === "Year" ? "Year" : "Month";
    const r = await dodoFetch(env, "/products", {
      name: b.name,
      description: b.description ?? "",
      tax_category: "saas",
      price: {
        type: b.recurring === false ? "one_time_price" : "recurring_price",
        price: b.price_cents,
        currency: b.currency ?? "USD",
        discount: 0,
        purchasing_power_parity: false,
        tax_inclusive: false,
        ...(b.recurring === false ? {} : {
          payment_frequency_count: 1, payment_frequency_interval: period,
          subscription_period_count: 1, subscription_period_interval: period,
          ...(b.trial_days ? { trial_period_days: b.trial_days } : {}),
        }),
      },
    });
    const d = (await r.json()) as { product_id?: string; id?: string };
    if (!r.ok) return json({ error: "product create failed", detail: d }, 502);
    return json({ product_id: d.product_id ?? d.id });
  }

  // Product introspection + maintenance — internal token only. GET lists the
  // Dodo catalog (used to verify periods after creation); PATCH updates or
  // archives a product ({archived:true} retires a wrongly-created one).
  if (isRead(req) && path === "/api/v1/billing/products") {
    const auth = req.headers.get("authorization") ?? "";
    if (!env.API_TOKEN || auth !== `Bearer ${env.API_TOKEN}`) return json({ error: "unauthorized" }, 401);
    const r = await dodoFetch(env, "/products?page_size=100", undefined, "GET");
    return json(await r.json(), r.status);
  }
  const prodMatch = path.match(/^\/api\/v1\/billing\/products\/(pdt_[\w]+)$/);
  if (prodMatch && (isRead(req) || req.method === "PATCH")) {
    const auth = req.headers.get("authorization") ?? "";
    if (!env.API_TOKEN || auth !== `Bearer ${env.API_TOKEN}`) return json({ error: "unauthorized" }, 401);
    const body = req.method === "PATCH" ? await req.json() : undefined;
    // HEAD probes must not forward HEAD to Dodo — use GET for the upstream read.
    const upstream = req.method === "PATCH" ? "PATCH" : "GET";
    const r = await dodoFetch(env, `/products/${prodMatch[1]}`, body, upstream);
    if (r.status === 204) return new Response(null, { status: 204 });
    const text = await r.text(); // Dodo PATCH answers 200/204 with an empty body
    return json(text ? JSON.parse(text) : { ok: true }, r.status);
  }

  // Checkout — internal token only (dashboard calls this server-side).
  if (req.method === "POST" && path === "/api/v1/billing/checkout") {
    const auth = req.headers.get("authorization") ?? "";
    if (!env.API_TOKEN || auth !== `Bearer ${env.API_TOKEN}`) return json({ error: "unauthorized" }, 401);
    const b = (await req.json()) as { product_id?: string; plan?: string; trial_days?: number };
    if (!b.product_id) return json({ error: "product_id required" }, 400);
    const trial = (b.trial_days ?? 0) > 0;
    const r = await dodoFetch(env, "/checkouts", {
      product_cart: [{ product_id: b.product_id, quantity: 1 }],
      return_url: (env.COMPANY_PRODUCT_ORIGIN ?? "https://checker.lazynext.com") + "/?billing_demo=1",
      metadata: { plan: b.plan ?? "", ...(trial ? { trial: "1" } : {}) },
      // Card-upfront free trial: Dodo collects the payment method now and
      // auto-converts to the recurring price when trial_period_days elapse.
      ...(trial ? { subscription_data: { trial_period_days: b.trial_days } } : {}),
    });
    const d = (await r.json()) as { checkout_url?: string; session_id?: string };
    if (!r.ok) return json({ error: "checkout failed", detail: d }, 502);
    return json({ mode: "test", checkout_url: d.checkout_url, session_id: d.session_id });
  }

  // Cancel a subscription — internal token. Immediate cancellation only:
  // the webhook downgrades the license on subscription.cancelled, so access
  // ends when Dodo says it ends. Pass subscription_id, or email to resolve
  // the customer's first active subscription via the Dodo API.
  if (req.method === "POST" && path === "/api/v1/billing/cancel") {
    const auth = req.headers.get("authorization") ?? "";
    if (!env.API_TOKEN || auth !== `Bearer ${env.API_TOKEN}`) return json({ error: "unauthorized" }, 401);
    const b = (await req.json()) as { subscription_id?: string; email?: string };
    let subId = b.subscription_id;
    if (!subId && b.email) {
      const cr = await dodoFetch(env, `/customers?email=${encodeURIComponent(b.email)}`, undefined, "GET");
      const cd = (await cr.json()) as { items?: { customer_id?: string }[] };
      const custId = cd.items?.[0]?.customer_id;
      if (!custId) return json({ error: "customer not found" }, 404);
      const sr = await dodoFetch(env, `/subscriptions?customer_id=${custId}&status=active`, undefined, "GET");
      const sd = (await sr.json()) as { items?: { subscription_id?: string }[] };
      subId = sd.items?.[0]?.subscription_id;
      if (!subId) return json({ error: "no active subscription" }, 404);
    }
    if (!subId) return json({ error: "subscription_id or email required" }, 400);
    const r = await dodoFetch(env, `/subscriptions/${subId}`, { status: "cancelled" }, "PATCH");
    const d = (await r.json()) as { status?: string; customer?: { email?: string }; metadata?: { plan?: string } };
    if (!r.ok) return json({ error: "cancel failed", detail: d }, 502);

    // Apply the downgrade synchronously — webhooks can lag or drop in test
    // mode, and a cancelled sub must not leave license:<email> = 'pro' while
    // we wait. When subscription.cancelled does arrive it repeats the same
    // writes (idempotent), so this is safe to do in both places.
    const subEmail = d.customer?.email?.toLowerCase() ?? b.email?.toLowerCase();
    const subs = await loadSubs(env);
    delete subs[subId];
    const planName = await saveSubs(env, subs);
    if (subEmail) {
      // Same multi-sub rule as the webhook: only revoke when the email has
      // no remaining active subscription.
      const owned = ownedPlans(subs, subEmail);
      const lic = owned.includes("pro") ? "pro" : (owned[0] ?? "free");
      await env.EPHEMERAL.put(`license:${subEmail}`, lic, { expirationTtl: 31_536_000 });
      await env.EPHEMERAL.delete(`trial:${subEmail}`);
    }
    await env.DB.prepare(
      "INSERT INTO bus_messages (channel, payload, created_at) VALUES ('billing.events', ?, datetime('now'))",
    ).bind(JSON.stringify({ type: "subscription.cancelled", plan: planName, from: "api", licensed: !!subEmail, mode: "test" })).run();
    return json({ ok: true, subscription_id: subId, status: d.status });
  }

  // List active subscriptions — internal token. Billing visibility for the
  // dashboard/ops and the source of truth for reconciling `subs:active`.
  if (isRead(req) && path === "/api/v1/billing/subscriptions") {
    const auth = req.headers.get("authorization") ?? "";
    if (!env.API_TOKEN || auth !== `Bearer ${env.API_TOKEN}`) return json({ error: "unauthorized" }, 401);
    const r = await dodoFetch(env, "/subscriptions?status=active", undefined, "GET");
    if (r.status === 503) return json({ error: "Test billing service unavailable" }, 503);
    const d = (await r.json()) as { items?: unknown[] };
    if (!r.ok) return json({ error: "list failed", detail: d }, 502);
    return json({ ok: true, mode: "test", subscriptions: d.items ?? [] });
  }

  // Current plan — public read for the dashboard.
  if (isRead(req) && path === "/api/v1/billing/plan") {
    const plan = await env.EPHEMERAL.get("plan");
    return json({ mode: "test", plan: plan ? JSON.parse(plan) : { name: "Founder" } });
  }

  // Usage snapshot for the dashboard. Counts have different units and
  // retention windows. They cannot measure a customer conversion rate.
  if (isRead(req) && path === "/api/v1/billing/funnel") {
    const auth = req.headers.get("authorization") ?? "";
    if (!env.API_TOKEN || auth !== `Bearer ${env.API_TOKEN}`) return json({ error: "unauthorized" }, 401);
    const [reports, leads, trials, licenses, mons] = await Promise.all([
      listAll(env.EPHEMERAL, "report:"),
      listAll(env.EPHEMERAL, "lead:"),
      listAll(env.EPHEMERAL, "trial:"),
      listAll(env.EPHEMERAL, "license:"),
      listAll(env.EPHEMERAL, "mon:"),
    ]);
    const leadCount = leads.filter(
      (k) => !k.name.endsWith(":stage") && !k.name.endsWith(":joined"),
    ).length;
    const trialCount = trials.filter((k) => !k.name.endsWith(":reminded")).length;
    const licVals = await Promise.all(licenses.map((k) => env.EPHEMERAL.get(k.name)));
    const proLicenses = licVals.filter((v) => v != null && v !== "free").length;
    const rawSubs = await env.EPHEMERAL.get("subs:active");
    const subsActive = rawSubs
      ? Object.keys(JSON.parse(rawSubs) as Record<string, string>).length
      : 0;
    const count = async (table: string) =>
      env.DB.prepare(`SELECT COUNT(*) c FROM ${table}`)
        .first<{ c: number }>()
        .then((r) => r?.c ?? 0)
        .catch(() => null);
    // Provenance-aware companion to scans_30d. `scans_30d` is raw scan VOLUME
    // (every stored report, including our dogfood monitor, the CI canary,
    // pasted-HTML payloads and fixtures — measured 125 of 132). This counts
    // the same records but only those whose scanned URL passes the same
    // external-host test as the benchmark corpus (benchHost in
    // ./scanprovenance), i.e. outside traffic. Keep both: volume is real,
    // it just isn't demand.
    const reportValues = await Promise.all(reports.map((k) => env.EPHEMERAL.get(k.name)));
    return json({
      billing_mode: "test",
      collected_revenue: null,
      scans_30d: reports.length,
      scans_external_30d: countExternalReports(reportValues),
      // Additive provenance stamp distribution — the machine-readable form of
      // the 2026-11-03 traffic audit. The product worker stamps each stored
      // report with a closed `src` vocabulary (web/ci/monitor/mcp/a2a/fixture/
      // unknown); records that predate the stamp are counted as `unstamped`.
      // `scans_by_src` never feeds scans_external_30d — the metric stays
      // purely host-based.
      scans_by_src: countBySource(reportValues),
      leads: leadCount,
      waitlist: await count("waitlist"),
      email_contacts: await count("email_contacts"),
      crm_leads: await count("crm_leads"),
      crm_engaged: await env.DB.prepare(
        "SELECT COUNT(*) c FROM crm_leads WHERE status='engaged'",
      ).first<{ c: number }>().then((r) => r?.c ?? 0).catch(() => null),
      trials_active: trialCount,
      licenses_pro: proLicenses,
      licenses_free: licVals.length - proLicenses,
      subscriptions_active: subsActive,
      monitors: mons.filter((k) => k.name !== "mon:last_sweep").length,
    });
  }

  return json({ error: "not found" }, 404);
}
