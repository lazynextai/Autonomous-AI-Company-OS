import { Buffer } from "node:buffer";

// Positives use the same fetch entry point as the released Worker. All
// identifiers below belong to an empty, one-run test database.
export async function core({ db, docs, request, origin, internal, key, state }) {
  const owner = { authorization: "Bearer " + internal },
    scoped = { "x-api-key": key };
  const api = "/api/v1/";
  const email = "qa@example.invalid";
  const assert = (ok) => {
    if (!ok) throw Error("Unexpected result");
  };
  async function run(method, template, data, opts = {}) {
    const label = method + " " + template;
    state.stage = label;
    assert(docs[template]?.[method.toLowerCase()]);
    const url = opts.url ?? template.replaceAll("{id}", "1");
    const service =
      template.startsWith(api) &&
      !template.startsWith(api + "keys") &&
      !template.startsWith(api + "billing/");
    const headers = opts.headers ?? (service || template === "/mcp" || template === "/a2a" ? scoped : owner);
    const res = await request(origin + url, {
      method,
      headers: { ...headers, "content-type": "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    if (res.status !== (opts.status ?? 200)) {
      state.failure = { route: label, status: res.status };
      throw Error("HTTP status");
    }
    if (res.ok) state.http[label] = res.status;
    else (state.guards ??= {})[label] = res.status;
    if (opts.binary) return Buffer.from(await res.arrayBuffer());
    if (!res.headers.get("content-type")?.includes("json")) return res.text();
    const out = await res.json();
    if (res.ok) assert(!out.error);
    return out;
  }
  const get = (path, opts) => run("GET", path, undefined, opts);
  const post = (path, data, status = 200, opts = {}) => run("POST", path, data, { ...opts, status });
  const make = (path, data) => post(api + path, data, 201);
  const edit = async (path, data, both = true) => {
    await run("PATCH", api + path + "/{id}", data);
    if (both) await run("PUT", api + path + "/{id}", data);
  };
  await db.prepare("INSERT INTO briefings(kind,subject,content) VALUES('test','Example','Synthetic')").run();
  for (const retired of [api + "waitlist", "/leads"]) {
    const closed = await post(retired, { email }, 410);
    assert(closed.error === "The waiting list is closed. No address was saved.");
    assert((await db.prepare("SELECT COUNT(*) AS n FROM waitlist WHERE email=?").bind(email).first()).n === 0);
  }
  const task = await make("tasks", { description: "Fictional training task" });
  assert(task.task_id);
  await make("crm/leads", { name: "Synthetic firm", company: "Test", email });
  await edit("crm/leads", { status: "qualified", notes: "Test" });
  await make("crm/leads/{id}/evidence", {
    claim: "Test claim",
    evidence_excerpt: "Sample",
    verification_method: "exact",
  });
  await post(
    "/evidence/record",
    { lead_id: 1, claim: "Test claim", evidence_excerpt: "Sample", verification_method: "exact" },
    201,
  );
  await make("support/tickets", { subject: "Example", body: "Synthetic", email });
  await edit("support/tickets", { status: "closed", priority: "normal" });
  await make("booking", {
    title: "Example",
    starts_at: "2030-05-01T09:00:00Z",
    ends_at: "2030-05-01T10:00:00Z",
  });
  await edit("booking", { status: "cancelled" }, false);
  await make("store/products", { name: "Practice item", price_cents: 300 });
  await make("store/orders", { product_id: 1, amount_cents: 300, customer_email: email });
  await make("marketing/contacts", { email, name: "Example" });
  await edit("marketing/contacts", { name: "Updated example", subscribed: false });
  await make("marketing/campaigns", { name: "Test draft", subject: "Preview", html: "<p>Example</p>" });
  await post(api + "knowledge/search", { query: "preview" });
  const issued = await make("keys", { name: "Temporary read", scopes: "read" });
  assert(issued.api_key?.startsWith("lzk_"));
  await post(api + "ops/breakers", { scope: "global", paused: true });
  await post(api + "ops/breakers/reset", { scope: "global" });
  await make("social/posts", {
    connector: "telegram",
    platform: "telegram",
    text: "Unsent test",
    scheduled_at: "2030-05-01T09:00:00Z",
  });
  await make("webhooks", { url: "https://example.invalid/inbox", events: ["qa.noop"] });
  for (const p of [
    "health",
    "status",
    "briefings",
    "briefings/{id}",
    "tasks",
    "agents",
    "webhooks",
    "webhooks/deliveries",
    "crm/leads",
    "crm/leads/{id}/evidence",
    "crm/evidence/summary",
    "crm/evidence/corroborations",
    "support/tickets",
    "booking",
    "store/products",
    "store/orders",
    "marketing/contacts",
    "marketing/campaigns",
    "marketing/stats",
    "connectors",
    "social/posts",
    "ops/breakers",
    "media",
    "signwell/events",
    "sign/requests",
    "billing/plan",
    "billing/funnel",
    "keys",
    "openapi.json",
    "docs",
  ]) {
    const body = await get(api + p);
    if (p === "crm/leads") assert(body.rows.some((row) => row.status === "qualified"));
    if (p === "support/tickets") assert(body.rows.some((row) => row.status === "closed"));
    if (p === "booking") assert(body.rows.some((row) => row.status === "cancelled"));
    if (p === "store/orders") assert(body.rows.some((row) => row.amount_cents === 300));
    if (p === "marketing/contacts")
      assert(body.rows.some((row) => row.name === "Updated example" && !row.subscribed));
    if (p === "keys") assert(!JSON.stringify(body).includes(issued.api_key));
  }
  for (const name of ["booking", "social/posts", "webhooks", "keys"])
    await run("DELETE", api + name + "/{id}", undefined, {
      url: api + name + (name === "keys" ? "/2" : "/1"),
    });
  await get(api + "status", { headers: { "x-api-key": issued.api_key }, status: 401 });
  state.checks["CRUD and revoked read key"] = true;
  for (const p of [
    "/evidence/corroborations",
    "/decision/packages",
    "/decision/blocks",
    "/capability/matrix",
    "/manifests",
    "/manifests/latest",
    "/ledger/summary",
    "/observer/reviews",
    "/.well-known/agent.json",
    "/widget.js",
    "/health",
  ])
    await get(p);
  const check = await post("/capability/check", { capability: "telegram" });
  assert(!check.configured && check.ok === null);
  await post("/capability/check", { capability: "telegram" }, 401, { headers: {} });
  await post("/capability/check", { capability: "telegram", url: "https://example.invalid" }, 400);
  await post("/mcp", { jsonrpc: "2.0", method: "tools/list", id: 1, params: {} });
  await post("/a2a", {
    jsonrpc: "2.0",
    method: "tasks/send",
    id: 1,
    params: { message: { parts: [{ text: "Synthetic workshop exercise" }] } },
  });
  for (const [route, data] of [
    ["/query", { sql: "SELECT 6*7 AS n" }],
    ["/batch", { statements: [{ sql: "SELECT 1" }] }],
    ["/bus/ensure", { channels: ["qa"], group: "example" }],
    ["/bus/publish", { channel: "qa", payload: '{"test":true}' }],
    ["/bus/poll", { channel: "qa", group: "example", consumer: "reader" }],
    ["/bus/pending", { channel: "qa", group: "example" }],
    ["/bus/ack", { channel: "qa", group: "example", ids: [1] }],
    ["/kv/put", { key: "qa:sample", value: "ok" }],
    ["/kv/get", { key: "qa:sample" }],
    ["/kv/list", { prefix: "qa:" }],
    ["/kv/delete", { key: "qa:sample" }],
    ["/unsubscribe", { email }],
    ["/observer/review", {}],
    ["/evidence/list", {}],
  ]) {
    const response = await post(route, data);
    if (route === "/kv/get") assert(response.value === "ok");
  }
  assert((await get("/kv/get", { url: "/kv/get?key=qa%3Asample" })).value === null);
  const auth = await post("/oauth/authorize", { scopes: "read" });
  assert(auth.code);
  const grant = { grant_type: "authorization_code", code: auth.code };
  const token = await post("/oauth/token", grant, 200, { headers: {} });
  assert(token.scope === "read" && token.token_type === "Bearer");
  assert((await post("/oauth/token", grant, 400, { headers: {} })).error === "invalid_grant");
  await get(api + "status", { headers: { "x-api-key": token.access_token } });
  state.checks["One-use authorization code"] = true;
  const templates = await get("/templates", { url: "/templates?include_body=1" });
  const pack = templates.packs.find((p) => p.name === "agency-accessibility");
  const manifest = await post("/manifests/validate", pack.body);
  assert(manifest.valid);
  await post("/manifests/activate", { name: manifest.name, version: manifest.version });
  assert((await get("/manifests/latest")).active);
  await post(
    "/ledger/append",
    {
      ref_type: "task",
      ref_id: "p-1",
      acceptance: "passed",
      duration_ms: 20,
      est_cost_cents: 0,
      agent_id: "review",
    },
    201,
  );
  await post(
    "/decision/packages",
    { title: "Test", target: "example-1", proposed_action: "Review an invented request" },
    201,
  );
  await post("/decision/packages/{id}/decide", {
    outcome: "rejected",
    decided_by: "operator",
    rationale: "Test only",
  });
  await post(
    "/decision/packages",
    { title: "Test cancellation", target: "example-2", proposed_action: "Review a synthetic change" },
    201,
  );
  await post("/decision/packages/{id}/void", { reason: "End practice" }, 200, {
    url: "/decision/packages/2/void",
  });
  await post("/social/schedule", { connector: "telegram", text: "Unsent draft", run_at: 2000000000000 }, 201);
  await get("/report/mission/{taskId}", { url: "/report/mission/" + task.task_id });
  const data_b64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const media = await make("media", {
    name: "fixture.png",
    type: "image/png",
    data_b64,
    rights_basis: "own",
  });
  const url = "/media/" + media.id;
  assert((await get("/media/{id}", { url, binary: true, headers: {} })).toString("base64") === data_b64);
  await run("DELETE", api + "media/{id}", undefined, { url: api + "media/" + media.id });
  await get("/media/{id}", { url, headers: {}, status: 404 });
  state.checks["Media readback and removal"] = true;
}
