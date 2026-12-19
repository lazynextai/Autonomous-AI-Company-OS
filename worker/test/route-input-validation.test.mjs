// Route input validation: a malformed body on an internal route must answer
// 400 naming the field, never an opaque 500.
//
// Root cause (2026-12-13 burst: 86 rows of `HTTP/1.1 500` in 15 seconds):
// the handlers trusted the body shape. `{}` reached `body.sql.trimStart()`,
// a missing bus field reached D1 as `Type 'undefined' not supported`, a null
// `group` hit a NOT NULL constraint, `batch([])` reached D1 as "No SQL
// statements detected", and `req.json()` on an empty body threw — every one of
// them surfaced through the top-level catch as `{"error":"<exception>"}`, 500.
//
// The handlers and route() are lifted straight out of src/index.ts (house
// pattern: the scan-provenance test slices the shipped source so tests cannot
// drift), and the fetch wrapper's catch is mirrored by `statusOf()` below.
// `loadModule` cannot take index.ts whole — it strips `export default`, which
// leaves an invalid statement — so the body-validation block, the three
// data handlers and route() are sliced by their function boundaries and
// transpiled, with the module's own imports stubbed as parameters.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import ts from "typescript";
import { readJson, fakeCtx, fakeDb, fakeKv } from "./helpers/lift.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const indexSource = readFileSync(join(HERE, "..", "src", "index.ts"), "utf8");

const jsonFn = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

// Everything from the body reader through /bus/poll: HttpError, requireJsonBody,
// isReadQuery, handleQuery, handleBatch, sleep, handleBusPoll.
const slice = indexSource.slice(
  indexSource.indexOf("async function readBody"),
  indexSource.indexOf("async function route("),
);
assert.ok(slice.includes("class HttpError"), "validation helpers must sit in the lifted slice");
assert.ok(slice.includes("async function handleBusPoll"), "handleBusPoll must sit in the lifted slice");

const sliceJs = ts.transpileModule(slice, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;

// `scanStatsHostViolation` is lifted from its own module (it has no imports, so
// the slice is self-contained) — the corpus guard is asserted against the real
// implementation, not a stub. `fanOut` is the only collaborator left and is
// fire-and-forget for briefing inserts.
const provenanceJs = ts.transpileModule(
  readFileSync(join(HERE, "..", "src", "scanprovenance.ts"), "utf8").replace(/^export /gm, ""),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText;
const { scanStatsHostViolation } = new Function(
  `${provenanceJs}; return { scanStatsHostViolation };`,
)();

const build = (deps = {}) =>
  new Function(
    "json",
    "scanStatsHostViolation",
    "fanOut",
    `${sliceJs}
     return { HttpError, readBody, requireJsonBody, handleJsonBody, handleQuery, handleBatch, handleBusPoll };`,
  )(deps.json ?? jsonFn, deps.scanStatsHostViolation ?? scanStatsHostViolation, deps.fanOut ?? (async () => undefined));

const mod = build();

// route() is the internal switch. Every collaborator it reaches is an import
// from another module (the handlers are defined in this slice), so they are
// derived from index.ts's own import list — a new import route() starts using
// is stubbed automatically instead of failing to load.
const routeSliceSource = indexSource.slice(
  indexSource.indexOf("async function route("),
  indexSource.indexOf("export default {"),
);
assert.ok(routeSliceSource.includes('case "/bus/publish"'), "route() must sit in the lifted slice");

const importedNames = new Set();
for (const m of indexSource.matchAll(/^import \{([\s\S]*?)\} from "[^"]+";$/gm)) {
  for (const part of m[1].split(",")) {
    const name = part.trim().split(/\s+as\s+/).pop()?.trim();
    if (name) importedNames.add(name);
  }
}
const collaborators = [...importedNames].filter(
  (n) => new RegExp(`\\b${n}\\b`).test(routeSliceSource) && !["json", "isRead", "headEmpty", "Env"].includes(n),
);
assert.ok(collaborators.includes("handleDecisionRoutes"), "collaborator scan must find the decision handler");

/** Build route() with every collaborator stubbed and recorded. */
const buildRoute = (extra = {}) => {
  const calls = [];
  const defaults = {
    CONNECTOR_IDS: ["x"],
    getContainer: () => ({ fetch: async () => jsonFn({ exec: true }) }),
  };
  const stubs = collaborators.map(
    (n) =>
      extra[n] ??
      defaults[n] ??
      (async (...args) => {
        calls.push({ name: n, args });
        return jsonFn({ stubbed: n });
      }),
  );
  const js = ts.transpileModule(`${slice}\n${routeSliceSource}`, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const out = new Function(
    ...collaborators,
    "json",
    "scanStatsHostViolation",
    "fanOut",
    "listAll",
    "isRead",
    `${js}\nreturn { route };`,
  )(
    ...stubs,
    jsonFn,
    scanStatsHostViolation,
    async () => undefined,
    async () => [],
    (r) => r.method === "GET" || r.method === "HEAD",
  );
  return { ...out, calls };
};

const post = (path, body) =>
  new Request(`https://ai-company.lazynext.net${path}`, {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const envOf = (db = fakeDb()) => ({ DB: db, EPHEMERAL: fakeKv(), VECTORS: {} });

// Mirrors the shipped fetch wrapper's catch: an HttpError carries its own
// status, anything else is a genuine fault and stays 500. The wrapper itself
// wraps `export default`, which the lift harness cannot load, so the mapping is
// asserted against the source below and mirrored here.
const statusOf = (e) => (e?.name === "HttpError" && typeof e.status === "number" ? e.status : 500);

/** Run route() and apply the fetch wrapper's status mapping. */
async function callRoute(routeMod, path, body, env = envOf()) {
  try {
    return await routeMod.route(post(path, body), env, fakeCtx(), path);
  } catch (e) {
    return jsonFn({ error: e.message }, statusOf(e));
  }
}

/** Assert the promise rejects with an HttpError carrying `status` and `text`. */
async function rejectsHttp(promise, expected) {
  await assert.rejects(promise, (e) => {
    assert.equal(statusOf(e), expected.status, `status for ${expected.error}`);
    assert.equal(e.message, expected.error);
    return true;
  });
}

// --- /query ---------------------------------------------------------------

test("/query rejects a malformed body with 400 naming the field", async () => {
  const cases = [
    [{}, "sql must be a non-empty string"],
    [{ sql: null }, "sql must be a non-empty string"],
    [{ sql: [1, 2] }, "sql must be a non-empty string"],
    [{ sql: "" }, "sql must be a non-empty string"],
    [{ sql: "   " }, "sql must be a non-empty string"],
    [{ sql: "SELECT 1", params: "x" }, "params must be an array"],
    [{ sql: "SELECT 1", params: { a: 1 } }, "params must be an array"],
  ];
  for (const [body, error] of cases) {
    const db = fakeDb();
    await rejectsHttp(mod.handleQuery(envOf(db), fakeCtx(), body), { status: 400, error });
    assert.equal(db.calls.length, 0, `D1 must not be touched for ${JSON.stringify(body)}`);
  }
});

test("/query rejects a non-object body (array/null/string) with 400", async () => {
  for (const body of [[], null, "SELECT 1", 42]) {
    const db = fakeDb();
    await rejectsHttp(mod.handleQuery(envOf(db), fakeCtx(), body), {
      status: 400,
      error: "body must be a JSON object",
    });
    assert.equal(db.calls.length, 0);
  }
});

test("/query valid read still answers 200 with the rows", async () => {
  const db = fakeDb([{ match: /^SELECT 1 AS ok/, handle: () => ({ results: [{ ok: 1 }] }) }]);
  const ctx = fakeCtx();
  const res = await mod.handleQuery(envOf(db), ctx, { sql: "SELECT 1 AS ok" });
  assert.equal(res.status, 200);
  assert.deepEqual(await readJson(res), { results: [{ ok: 1 }] });
  assert.equal(db.calls[0].sql, "SELECT 1 AS ok");
  assert.deepEqual(db.calls[0].params, []);
});

test("/query valid write keeps the audit trail + meta passthrough", async () => {
  const db = fakeDb([
    { match: /^INSERT INTO task_log/, handle: () => ({ success: true, meta: { changes: 1, last_row_id: 7 } }) },
  ]);
  const ctx = fakeCtx();
  const res = await mod.handleQuery(envOf(db), ctx, {
    sql: "INSERT INTO task_log (status) VALUES (?)",
    params: ["pending"],
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await readJson(res), { success: true, meta: { changes: 1, last_row_id: 7 } });
  await ctx.flush();
  const audit = db.calls.find((c) => c.sql.startsWith("INSERT INTO episodic_events"));
  assert.ok(audit, "a non-read /query write must still be audited");
  assert.deepEqual(JSON.parse(audit.params[0]), {
    sql: "INSERT INTO task_log (status) VALUES (?)",
    changes: 1,
  });
});

test("/query keeps the scan_stats host guard as a 400 (not a 500, not a write)", async () => {
  const db = fakeDb();
  const res = await mod.handleQuery(envOf(db), fakeCtx(), {
    sql: "INSERT INTO scan_stats (host) VALUES (?)",
    params: ["127.0.0.1"],
  });
  assert.equal(res.status, 400);
  const body = await readJson(res);
  assert.equal(body.error, "scan_stats row rejected");
  assert.equal(db.calls.length, 0);
});

// --- /batch ---------------------------------------------------------------

test("/batch rejects a malformed envelope with 400 naming the field", async () => {
  const cases = [
    [{}, "statements must be an array"],
    [{ statements: [] }, "statements must not be empty"],
    [{ statements: "SELECT 1" }, "statements must be an array"],
    [{ statements: [null] }, "statements[0] must be an object"],
    [{ statements: [{ sql: 1 }] }, "statements[0].sql must be a non-empty string"],
    [{ statements: [{ sql: "SELECT 1" }, { sql: "" }] }, "statements[1].sql must be a non-empty string"],
    [{ statements: [{ sql: "SELECT 1", params: "x" }] }, "statements[0].params must be an array"],
  ];
  for (const [body, error] of cases) {
    const db = fakeDb();
    await rejectsHttp(mod.handleBatch(envOf(db), fakeCtx(), body), { status: 400, error });
    assert.equal(db.calls.length, 0, `D1 must not be touched for ${JSON.stringify(body)}`);
  }
});

test("/batch valid statements still answer 200 with per-statement results", async () => {
  const db = fakeDb([{ match: /^SELECT 1/, handle: () => ({ success: true, results: [{ one: 1 }] }) }]);
  const res = await mod.handleBatch(envOf(db), fakeCtx(), {
    statements: [{ sql: "SELECT 1" }, { sql: "SELECT 2" }],
  });
  assert.equal(res.status, 200);
  const body = await readJson(res);
  assert.equal(body.results.length, 2);
  assert.deepEqual(body.results[0].results, [{ one: 1 }]);
});

test("/batch keeps the per-statement scan_stats guard as a 400 with batch:true", async () => {
  const db = fakeDb();
  const res = await mod.handleBatch(envOf(db), fakeCtx(), {
    statements: [
      { sql: "SELECT 1" },
      { sql: "INSERT INTO scan_stats (host) VALUES (?)", params: ["localhost"] },
    ],
  });
  assert.equal(res.status, 400);
  const body = await readJson(res);
  assert.equal(body.error, "scan_stats row rejected");
  assert.equal(body.batch, true);
  assert.equal(db.calls.length, 0);
});

// --- /bus/poll ------------------------------------------------------------

test("/bus/poll requires channel, group and consumer before touching D1", async () => {
  const cases = [
    [{}, "channel must be a non-empty string"],
    [{ channel: null, group: "g", consumer: "c" }, "channel must be a non-empty string"],
    [{ channel: "", group: "g", consumer: "c" }, "channel must be a non-empty string"],
    [{ channel: "ch" }, "group must be a non-empty string"],
    [{ channel: "ch", group: null, consumer: "c" }, "group must be a non-empty string"],
    [{ channel: "ch", group: "g" }, "consumer must be a non-empty string"],
    [{ channel: "ch", group: "g", consumer: null }, "consumer must be a non-empty string"],
    [{ channel: "ch", group: "g", consumer: "  " }, "consumer must be a non-empty string"],
  ];
  for (const [body, error] of cases) {
    const db = fakeDb();
    await rejectsHttp(mod.handleBusPoll(envOf(db), body), { status: 400, error });
    assert.equal(db.calls.length, 0, `D1 must not be touched for ${JSON.stringify(body)}`);
  }
});

test("/bus/poll rejects a non-object body with 400", async () => {
  const db = fakeDb();
  await rejectsHttp(mod.handleBusPoll(envOf(db), null), {
    status: 400,
    error: "body must be a JSON object",
  });
  assert.equal(db.calls.length, 0);
});

test("/bus/poll valid request still answers 200 with an empty message list", async () => {
  const db = fakeDb();
  const res = await mod.handleBusPoll(envOf(db), {
    channel: "cto.tasks.frontend",
    group: "probe",
    consumer: "ops-check",
    count: 0,
    wait_ms: 0,
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await readJson(res), { messages: [] });
  // The first statement is still the offset bootstrap, with the validated fields.
  assert.match(db.calls[0].sql, /INSERT OR IGNORE INTO bus_offsets/);
  assert.deepEqual(db.calls[0].params, ["cto.tasks.frontend", "probe"]);
  // count: 0 and wait_ms: 0 clamp exactly as before (LIMIT 0 → no rows).
  const poll = db.calls.find((c) => c.sql.includes("FROM bus_messages m"));
  assert.equal(poll.params[3], 0);
});

// --- body parsing + status mapping ---------------------------------------

test("readBody turns malformed and empty JSON into a 400 HttpError", async () => {
  const post = (body) => new Request("https://ai-company.lazynext.net/query", { method: "POST", body });
  await rejectsHttp(mod.readBody(post("{")), { status: 400, error: "invalid JSON body" });
  await rejectsHttp(mod.readBody(post("")), { status: 400, error: "invalid JSON body" });
  await rejectsHttp(mod.readBody(post("<html>")), { status: 400, error: "invalid JSON body" });
  assert.deepEqual(await mod.readBody(post('{"sql":"SELECT 1"}')), { sql: "SELECT 1" });
});

test("requireJsonBody answers 400 for malformed JSON and for non-object bodies", async () => {
  const post = (body) => new Request("https://ai-company.lazynext.net/decision/packages", { method: "POST", body });
  const bad = await mod.requireJsonBody(post("{"));
  assert.equal(bad.res.status, 400);
  assert.equal((await readJson(bad.res)).error, "invalid JSON body");

  const array = await mod.requireJsonBody(post("[]"));
  assert.equal(array.res.status, 400);
  assert.equal((await readJson(array.res)).reason, "expected a JSON object");

  const ok = await mod.requireJsonBody(post('{"title":"x"}'));
  assert.deepEqual(ok.body, { title: "x" });
});

test("the fetch wrapper maps HttpError to its status and keeps other faults at 500", () => {
  // The wrapper wraps `export default`, which the lift harness cannot load, so
  // the mapping itself is asserted against the shipped source.
  assert.match(
    indexSource,
    /if \(e instanceof HttpError\) return json\(\{ error: e\.message \}, e\.status\);/,
  );
  assert.match(indexSource, /return json\(\{ error: e instanceof Error \? e\.message : String\(e\) \}, 500\);/);
});

test("route() hands the raw body to the validated handlers", () => {
  assert.match(indexSource, /case "\/query":\s*\n\s*return handleQuery\(env, ctx, await readBody\(req\)\);/);
  assert.match(indexSource, /case "\/batch":\s*\n\s*return handleBatch\(env, ctx, await readBody\(req\)\);/);
  assert.match(indexSource, /case "\/bus\/poll":\s*\n\s*return handleBusPoll\(env, await readBody\(req\)\);/);
  // /decision/* and the governance writes no longer swallow a malformed body
  // into `{}` — that hid caller bugs behind a handler-shaped 400/404.
  assert.match(indexSource, /const b = await requireJsonBody\(req\);\s*\n\s*if \("res" in b\) return b\.res;/);
  assert.match(indexSource, /const raw = await requireJsonBody\(req\);\s*\n\s*if \("res" in raw\) return raw\.res;/);
  assert.equal(/readBody<Record<string, unknown>>\(req\)\.catch\(\(\) => \(\{\}\)\)/.test(indexSource), false);
});

// --- route(): malformed bodies -------------------------------------------

test("route answers 400 for a malformed or empty JSON body on every body route", async () => {
  const { route } = buildRoute();
  const paths = ["/query", "/batch", "/bus/poll", "/bus/publish", "/bus/ack", "/bus/pending", "/bus/ensure", "/kv/put", "/kv/delete", "/decision/packages", "/decision/packages/1/decide", "/ledger/append", "/manifests/activate", "/observer/review", "/unsubscribe", "/social/schedule", "/sign/request", "/evidence/record", "/vectorize/upsert"];
  for (const path of paths) {
    for (const body of ["{", "", "<html>"]) {
      const res = await callRoute({ route }, path, body);
      assert.equal(res.status, 400, `${path} with ${JSON.stringify(body)}`);
      assert.deepEqual(await readJson(res), { error: "invalid JSON body" });
    }
  }
  // /agent/generate refuses at the binding check first (503 when AI is not
  // configured, unchanged) — with a binding it validates like the rest.
  const withAi = { ...envOf(), AI: { run: async () => ({ response: "x" }) } };
  for (const body of ["{", "", "<html>"]) {
    const res = await callRoute({ route }, "/agent/generate", body, withAi);
    assert.equal(res.status, 400);
    assert.deepEqual(await readJson(res), { error: "invalid JSON body" });
  }
});

test("route rejects a non-object JSON body where an object is required", async () => {
  const { route } = buildRoute();
  for (const path of ["/decision/packages", "/ledger/append", "/manifests/activate"]) {
    const res = await callRoute({ route }, path, "[]");
    assert.equal(res.status, 400, path);
    assert.deepEqual(await readJson(res), {
      error: "invalid JSON body",
      reason: "expected a JSON object",
    });
  }
  const sign = await callRoute({ route }, "/sign/request", '"text"');
  assert.equal(sign.status, 400);
});

test("route /decision/* still reaches the handler with a valid body", async () => {
  const { route, calls } = buildRoute();
  const res = await callRoute({ route }, "/decision/packages", { title: "t", proposed_action: "p" });
  assert.equal(res.status, 200);
  const hit = calls.find((c) => c.name === "handleDecisionRoutes");
  assert.ok(hit, "the decision handler must run");
  assert.deepEqual(hit.args.slice(1, 3), ["/decision/packages", "POST"]);
  assert.deepEqual(hit.args[3], { title: "t", proposed_action: "p" });
});

// --- route(): bus publish / ack / pending / ensure ------------------------

test("/bus/publish names the missing field instead of a D1 type error", async () => {
  const cases = [
    [{}, "channel must be a non-empty string"],
    [{ channel: null }, "channel must be a non-empty string"],
    [{ channel: "copilot" }, "payload required"],
    [{ channel: "copilot", payload: null }, "payload required"],
  ];
  for (const [body, error] of cases) {
    const { route, calls } = buildRoute();
    const res = await callRoute({ route }, "/bus/publish", body);
    assert.equal(res.status, 400);
    assert.deepEqual(await readJson(res), { error });
    assert.equal(calls.some((c) => c.name === "publishToBus"), false, "no bus write on a 400");
  }
});

test("/bus/publish still accepts a string payload and serializes an object one", async () => {
  const seen = [];
  const { route } = buildRoute({ publishToBus: async (_e, _c, channel, payload) => (seen.push({ channel, payload }), "42") });
  const str = await callRoute({ route }, "/bus/publish", { channel: "copilot", payload: "hello" });
  assert.equal(str.status, 200);
  assert.deepEqual(await readJson(str), { id: "42" });
  // The dashboard copilot posts `{from, text}` — a first-party caller that
  // used to reach D1 with an object and throw.
  const obj = await callRoute({ route }, "/bus/publish", { channel: "copilot", payload: { from: "x", text: "y" } });
  assert.equal(obj.status, 200);
  assert.deepEqual(seen, [
    { channel: "copilot", payload: "hello" },
    { channel: "copilot", payload: JSON.stringify({ from: "x", text: "y" }) },
  ]);
});

test("/bus/ack validates ids, channel and group before the DELETE", async () => {
  for (const [body, error] of [
    [{ channel: "c", group: "g", ids: "abc" }, "ids must be an array"],
    [{ channel: "c", group: "g", ids: { a: 1 } }, "ids must be an array"],
    [{ group: "g", ids: [1] }, "channel must be a non-empty string"],
    [{ channel: "c", ids: [1] }, "group must be a non-empty string"],
  ]) {
    const db = fakeDb();
    const { route } = buildRoute();
    const res = await callRoute({ route }, "/bus/ack", body, envOf(db));
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.deepEqual(await readJson(res), { error });
    assert.equal(db.calls.length, 0, "no DELETE on a 400");
  }
  // An empty id list is the caller saying "nothing to ack" — 200, no writes.
  const db = fakeDb();
  const { route } = buildRoute();
  const res = await callRoute({ route }, "/bus/ack", { ids: [] }, envOf(db));
  assert.equal(res.status, 200);
  assert.equal(db.calls.length, 0);
});

test("/bus/pending and /bus/ensure require channel / channels / group", async () => {
  const { route } = buildRoute();
  for (const [path, body, error] of [
    ["/bus/pending", {}, "channel must be a non-empty string"],
    ["/bus/pending", { channel: 5 }, "channel must be a non-empty string"],
    ["/bus/ensure", {}, "channels must be an array"],
    ["/bus/ensure", { channels: "a" }, "channels must be an array"],
    ["/bus/ensure", { channels: ["a"] }, "group must be a non-empty string"],
  ]) {
    const db = fakeDb();
    const res = await callRoute({ route }, path, body, envOf(db));
    assert.equal(res.status, 400, `${path} ${JSON.stringify(body)}`);
    assert.deepEqual(await readJson(res), { error });
    assert.equal(db.calls.length, 0);
  }
  const db = fakeDb([{ match: /^SELECT message_id/, handle: () => ({ results: [{ message_id: 1 }] }) }]);
  const ok = await callRoute({ route }, "/bus/pending", { channel: "c" }, envOf(db));
  assert.equal(ok.status, 200);
  assert.equal((await readJson(ok)).count, 1);
});

// --- route(): KV ----------------------------------------------------------

test("/kv/put validates key, value and ttl, and keeps non-string values as JSON text", async () => {
  const { route } = buildRoute();
  for (const [body, error] of [
    [{}, "key must be a non-empty string"],
    [{ key: "" }, "key must be a non-empty string"],
    [{ key: "k" }, "value required"],
    [{ key: "k", value: null }, "value required"],
    [{ key: "k", value: "v", ttl: "x" }, "ttl must be a number"],
  ]) {
    const env = envOf();
    const res = await callRoute({ route }, "/kv/put", body, env);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.deepEqual(await readJson(res), { error });
    assert.equal(env.EPHEMERAL.map.size, 0, "no KV write on a 400");
  }
  const env = envOf();
  const obj = await callRoute({ route }, "/kv/put", { key: "config:obj", value: { a: 1 } }, env);
  assert.equal(obj.status, 200);
  assert.equal(env.EPHEMERAL.map.get("config:obj"), '{"a":1}');
});

test("/kv/get, /kv/list and /kv/delete validate their field types", async () => {
  const { route } = buildRoute();
  for (const [path, body, error] of [
    ["/kv/get", { key: { a: 1 } }, "key must be a string"],
    ["/kv/list", { prefix: 5 }, "prefix must be a string"],
    ["/kv/delete", {}, "key must be a non-empty string"],
  ]) {
    const res = await callRoute({ route }, path, body);
    assert.equal(res.status, 400, `${path} ${JSON.stringify(body)}`);
    assert.deepEqual(await readJson(res), { error });
  }
  const env = envOf();
  env.EPHEMERAL.map.set("a", "1");
  const got = await callRoute({ route }, "/kv/get", { key: "a" }, env);
  assert.deepEqual(await readJson(got), { value: "1" });
  const missing = await callRoute({ route }, "/kv/get", {}, env);
  assert.deepEqual(await readJson(missing), { value: null });
});

// --- route(): vectorize ---------------------------------------------------

test("/vectorize routes name the malformed field", async () => {
  const { route } = buildRoute();
  for (const [path, body, error] of [
    ["/vectorize/upsert", {}, "vectors must be an array"],
    ["/vectorize/upsert", { vectors: [null] }, "vectors[0] must be {id: string, values: number[]}"],
    ["/vectorize/upsert", { vectors: [{ id: 1, values: [] }] }, "vectors[0] must be {id: string, values: number[]}"],
    ["/vectorize/upsert", { vectors: [{ id: "a" }] }, "vectors[0] must be {id: string, values: number[]}"],
    ["/vectorize/query", {}, "vector must be a number array"],
    ["/vectorize/delete", {}, "ids must be an array"],
  ]) {
    const env = envOf();
    env.VECTORS = { upsert: async () => ({ count: 0 }), query: async () => ({ matches: [] }), deleteByIds: async () => ({}) };
    const res = await callRoute({ route }, path, body, env);
    assert.equal(res.status, 400, `${path} ${JSON.stringify(body)}`);
    assert.deepEqual(await readJson(res), { error });
  }
});

// --- route(): fleet / email / social / evidence ---------------------------

test("/agent/generate keeps its 503 without an AI binding and names missing fields with one", async () => {
  const { route } = buildRoute();
  const noAi = await callRoute({ route }, "/agent/generate", {});
  assert.equal(noAi.status, 503);
  assert.deepEqual(await readJson(noAi), { error: "AI binding not configured" });

  const aiCalls = [];
  const env = {
    ...envOf(),
    AI: { run: async (model, input) => (aiCalls.push(input), { response: "hi" }) },
  };
  for (const [body, error] of [
    [{}, "system must be a non-empty string"],
    [{ system: "s" }, "prompt must be a non-empty string"],
    [{ system: "s", prompt: "p", max_tokens: "many" }, "max_tokens must be a number"],
  ]) {
    const res = await callRoute({ route }, "/agent/generate", body, env);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.deepEqual(await readJson(res), { error });
  }
  assert.equal(aiCalls.length, 0, "no model call on a 400");
  const ok = await callRoute({ route }, "/agent/generate", { system: "s", prompt: "p" }, env);
  assert.equal(ok.status, 200);
  assert.deepEqual(await readJson(ok), { text: "hi" });
});

test("retired /leads ignores contact details, including invalid input", async () => {
  const { route } = buildRoute();
  for (const body of ["{", "", {}, { email: { a: 1 } }, { email: "test@example.invalid", source: "product" }]) {
    const res = await callRoute({ route }, "/leads", body);
    assert.equal(res.status, 410);
    assert.deepEqual(await readJson(res), { error: "The waiting list is closed. No address was saved." });
  }
});

test("/email/send and /unsubscribe keep their 400 contract for bad input", async () => {
  const { route } = buildRoute();
  for (const [path, body, error] of [
    ["/email/send", {}, "to, subject, html required"],
    ["/email/send", { to: "a@b.c", subject: "s", html: {} }, "to, subject, html must be strings"],
    ["/unsubscribe", {}, "email required"],
    ["/unsubscribe", { email: 42 }, "email required"],
  ]) {
    const res = await callRoute({ route }, path, body);
    assert.equal(res.status, 400, `${path} ${JSON.stringify(body)}`);
    assert.deepEqual(await readJson(res), { error });
  }
});

test("/social/schedule validates run_at and still enqueues a valid post", async () => {
  const { route } = buildRoute({ CONNECTOR_IDS: ["x"] });
  const bad = await callRoute({ route }, "/social/schedule", { connector: "x", text: "hi", run_at: "soon" });
  assert.equal(bad.status, 400);
  assert.deepEqual(await readJson(bad), { error: "run_at must be a number (unix seconds)" });

  const db = fakeDb([{ match: /^INSERT INTO social_posts/, handle: () => ({ success: true, meta: { last_row_id: 9 } }) }]);
  const ok = await callRoute({ route }, "/social/schedule", { connector: "x", text: "hi" }, envOf(db));
  assert.equal(ok.status, 201);
  assert.deepEqual(await readJson(ok), { id: 9, status: "queued" });
});

test("/evidence/record and /evidence/list keep their existing behaviour", async () => {
  const evidence = [];
  const { route } = buildRoute({
    recordLeadEvidence: async (_e, leadId, body) => (evidence.push({ leadId, body }), jsonFn({ ok: true }, 201)),
    evidenceSummary: async () => jsonFn({ summary: true }),
  });
  const missing = await callRoute({ route }, "/evidence/record", {});
  assert.equal(missing.status, 400);
  assert.deepEqual(await readJson(missing), { error: "lead_id required" });
  const ok = await callRoute({ route }, "/evidence/record", { lead_id: 3, claim: "c" });
  assert.equal(ok.status, 201);
  assert.deepEqual(evidence, [{ leadId: 3, body: { lead_id: 3, claim: "c" } }]);
  const list = await callRoute({ route }, "/evidence/list", {});
  assert.equal(list.status, 200);
  assert.deepEqual(await readJson(list), { summary: true });
});

// --- route(): the happy paths the fleet relies on -------------------------

test("well-formed /query and /bus/poll still answer 200 through route()", async () => {
  const db = fakeDb([
    { match: /^SELECT 1 AS ok/, handle: () => ({ results: [{ ok: 1 }] }) },
  ]);
  const { route } = buildRoute();
  const query = await callRoute({ route }, "/query", { sql: "SELECT 1 AS ok" }, envOf(db));
  assert.equal(query.status, 200);
  assert.deepEqual(await readJson(query), { results: [{ ok: 1 }] });

  const pollDb = fakeDb();
  const poll = await callRoute(
    { route },
    "/bus/poll",
    { channel: "cto.tasks.frontend", group: "probe", consumer: "ops-check", count: 0, wait_ms: 0 },
    envOf(pollDb),
  );
  assert.equal(poll.status, 200);
  assert.deepEqual(await readJson(poll), { messages: [] });
});

test("unknown paths and non-POST reads keep their 404 / read behaviour", async () => {
  const { route } = buildRoute({ listDecisionPackages: async () => jsonFn({ packages: [] }) });
  const notFound = await callRoute({ route }, "/nope", {});
  assert.equal(notFound.status, 404);
  const read = await route(
    new Request("https://ai-company.lazynext.net/decision/packages", { method: "GET" }),
    envOf(),
    fakeCtx(),
    "/decision/packages",
  );
  assert.equal(read.status, 200);
  assert.deepEqual(await readJson(read), { packages: [] });
});

// --- route(): delegated handlers read the body themselves -----------------
// /scrape, /render, /pdf, /browse and /websearch parse the request inside
// their own modules (scrape.ts / websearch.ts); a malformed body used to throw
// there and surface as a 500. route() wraps them with handleJsonBody.
test("route() wraps the self-parsing handlers with the body guard", () => {
  for (const handler of ["handleScrape", "handleRender", "handlePdf", "handleBrowse", "handleWebSearch"]) {
    assert.match(
      indexSource,
      new RegExp(`return handleJsonBody\\(${handler}\\)\\(req, env\\);`),
      `${handler} must go through handleJsonBody`,
    );
  }
  assert.equal(/return handleScrape\(req, env\);/.test(indexSource), false);
});

test("handleJsonBody answers 400 before the handler runs, and passes a valid body through", async () => {
  const seen = [];
  const handler = async (req, env) => {
    seen.push(await req.json());
    return jsonFn({ ok: true }, 201);
  };
  const wrapped = mod.handleJsonBody(handler);
  for (const body of ["{", "", "<html>", "[]", "null", '"x"']) {
    const res = await wrapped(post("/scrape", body), envOf());
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  assert.equal(seen.length, 0, "the handler must never see a malformed body");
  const ok = await wrapped(post("/scrape", { url: "https://example.com/" }), envOf());
  assert.equal(ok.status, 201);
  assert.deepEqual(seen, [{ url: "https://example.com/" }]);
});
