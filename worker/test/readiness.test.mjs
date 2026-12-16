import { readFileSync as readCatalogue } from "node:fs";
// Capability / readiness matrix (roadmap P3) — honest states, zero-side-effect
// probe targets, the 6h refresh gate, and the breadcrumb roll-up. The probe
// loop itself is only ever exercised with stubbed fetch; no live probes in CI.
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, fakeDb, fakeKv, readJson } from "./helpers/lift.mjs";

const jsonFn = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

const stubServices = {
  CONNECTOR_IDS: ["x", "brevo", "github", "gitlab", "telegram", "linkedin", "slack"],
  connCred: async (_env, id) => (id === "slack" ? null : id === "telegram" ? "123:fixture:-5" : `cred:${id}`),
  brevoCred: async () => ({ from: "support@lazynext.com", key: "k" }),
};

const mod = loadModule(
  "readiness.ts",
  { json: jsonFn, ...stubServices },
  [
    "STALE_MS", "probeFor", "classifyCapability", "matrixSummary", "readinessBreadcrumbs",
    "refreshCapabilityReadiness", "capabilityMatrix", "probeSupport", "isXAuth1Quad", "X_AUTH1_PROBE_REASON",
  ],
);

// --- probe targets ---------------------------------------------------------
test("probe targets are read-only GETs that never touch a credential store", () => {
  assert.ok(mod.probeFor("x", "tok").url.startsWith("https://"));
  assert.ok(mod.probeFor("brevo", "k").url.includes("api.brevo.com"));
  assert.ok(mod.probeFor("github", "t").headers["user-agent"] === "lazynext-readiness-probe");
  assert.equal(mod.probeFor("slack", ""), null, "a write-only connector has no probe");
  assert.equal(mod.probeFor("linkedin", "x"), null);
  assert.equal(mod.probeFor("telegram", ""), null, "a malformed telegram cred yields no probe");
  assert.equal(mod.probeFor("telegram", "123:fixture"), null);
  assert.equal(mod.probeFor("telegram", "123:fixture:@sample").url,"https://api.telegram.org/bot123:fixture/getMe");
  for (const target of ["x", "brevo", "github", "gitlab", "telegram"].map((c) => mod.probeFor(c, c === "telegram" ? "123:fixture:-5" : "c"))) {
    assert.ok(target && !/:\/\/.*(set|post|create|send)/i.test(target.url), "probes never mutate");
  }
});

// --- X credential shapes (regression: the false `probe-failed HTTP 401`) ----
// `conn:x` is a durable OAuth1 user quad `ck|cs|at|ats` in production. Sending
// it as a bearer token is a guaranteed 401 even though the same quad posts
// successfully through OAuth1 signing — a health signal that lied.
const X_QUAD = "ck|cs|at|ats";
const X_BEARER = "user-access-token";

function modWithCreds(map, exportNames = ["probeFor", "probeSupport", "isXAuth1Quad", "X_AUTH1_PROBE_REASON", "refreshCapabilityReadiness", "capabilityMatrix"]) {
  return loadModule(
    "readiness.ts",
    {
      json: jsonFn,
      CONNECTOR_IDS: Object.keys(map),
      connCred: async (_env, id) => map[id] ?? null,
      brevoCred: async () => null,
    },
    exportNames,
  );
}

test("an OAuth1 quad is recognised and never probed with a bearer header", () => {
  assert.equal(mod.isXAuth1Quad(X_QUAD), true);
  assert.equal(mod.isXAuth1Quad(X_BEARER), false);
  assert.equal(mod.isXAuth1Quad("ck|cs|at"), false, "three parts is not a quad");

  assert.equal(mod.probeFor("x", X_QUAD), null, "a quad has no bearer probe");
  const support = mod.probeSupport("x", X_QUAD);
  assert.equal(support.supported, false);
  assert.match(support.reason, /OAuth1/);
  assert.match(support.reason, /skipped/);
  assert.doesNotMatch(support.reason, /^HTTP \d+/, "the reason is an explanation, not a fake status");

  // The bearer form is still probed, against the authenticated user (no hardcoded handle).
  const bearer = mod.probeFor("x", X_BEARER);
  assert.equal(bearer.url, "https://api.x.com/2/users/me");
  assert.equal(bearer.headers.authorization, `Bearer ${X_BEARER}`);
  assert.equal(mod.probeSupport("x", X_BEARER).supported, true);
});

test("a quad-shaped x credential is recorded probe-unsupported, never probe-failed", async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    return new Response("{}", { status: 200 });
  };
  const xmod = modWithCreds({ x: X_QUAD });
  const db = fakeDb();
  try {
    const out = await xmod.refreshCapabilityReadiness({ DB: db, EPHEMERAL: fakeKv() });
    assert.equal(out.probed, 0, "nothing was probed — the credential shape is not probeable");
    assert.equal(out.failed, 0, "no false failure is recorded");
    assert.equal(out.unsupported, 1);
    assert.equal(calls.length, 0, "no external call is made for the quad");

    const row = db.calls.find((c) => /INSERT INTO capability_readiness/.test(c.sql) && c.params[0] === "x");
    assert.equal(row.params[1], null, "no probe timestamp");
    assert.equal(row.params[2], null, "no probe verdict");
    assert.match(String(row.params[3]), /OAuth1/, "the truthful reason is stored in last_error");
    assert.equal(row.params[4], 0, "probe_supported = 0");
    assert.doesNotMatch(String(row.params[3]), /HTTP 401/);

    const sql = db.calls.find((c) => /INSERT INTO capability_readiness/.test(c.sql)).sql;
    assert.match(sql, /CASE WHEN excluded\.probe_supported = 0 THEN NULL/, "a stale 401 verdict is cleared, not COALESCEd forward");
  } finally {
    delete globalThis.fetch;
  }
});

test("the matrix drops the stale x 401 row instead of republishing it", async () => {
  const xmod = modWithCreds({ x: X_QUAD });
  const db = fakeDb([
    {
      match: /FROM capability_readiness/,
      handle: () => ({
        results: [{
          capability: "x", last_probe_at: new Date().toISOString(), last_probe_ok: 0,
          last_error: "HTTP 401", documented: 1, probe_supported: 1, keystore: "kv",
        }],
      }),
    },
  ]);
  const body = await readJson(await xmod.capabilityMatrix({ DB: db, EPHEMERAL: fakeKv({ "conn:x": X_QUAD }) }));
  const x = body.connectors.find((c) => c.capability === "x");
  assert.equal(x.state, "configured-unprobed", "configured, but no health claim either way");
  assert.equal(x.probe_supported, false);
  assert.equal(x.last_probe_ok, null, "the pre-fix verdict does not survive");
  assert.equal(x.last_probe_at, null);
  assert.match(x.last_error, /OAuth1/);
  assert.doesNotMatch(x.last_error, /HTTP 401/);
  assert.equal(body.summary["probe-failed"], 0);
});

test("a bearer-shaped x credential still gets a real probe verdict", async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ data: { id: "1", username: "Lazynextai" } }), { status: 200 });
  };
  const xmod = modWithCreds({ x: X_BEARER });
  const db = fakeDb([
    { match: /FROM capability_readiness/, handle: () => ({ results: [] }) },
  ]);
  try {
    const out = await xmod.refreshCapabilityReadiness({ DB: db, EPHEMERAL: fakeKv() });
    assert.equal(out.probed, 1);
    assert.equal(out.ok, 1);
    assert.deepEqual(calls, ["https://api.x.com/2/users/me"]);
    const body = await readJson(await xmod.capabilityMatrix({ DB: db, EPHEMERAL: fakeKv({ "conn:x": X_BEARER }) }));
    assert.equal(body.connectors[0].probe_supported, true);
  } finally {
    delete globalThis.fetch;
  }
});

// --- classification --------------------------------------------------------
test("states distinguish configured, probed, stale and documented-only", () => {
  const base = { configured: true, documented: true, probe_supported: true };
  const now = Date.now();
  const fresh = new Date(now - 60_000).toISOString();

  assert.equal(mod.classifyCapability({ ...base, configured: false, documented: false }, now), "absent");
  assert.equal(mod.classifyCapability({ ...base, configured: false, documented: true }, now), "documented-only");
  assert.equal(mod.classifyCapability({ ...base, last_probe_at: null }, now), "configured-unprobed");
  assert.equal(mod.classifyCapability({ ...base, last_probe_at: fresh, last_probe_ok: 1 }, now), "probe-ok");
  assert.equal(mod.classifyCapability({ ...base, last_probe_at: fresh, last_probe_ok: 0 }, now), "probe-failed");
  assert.equal(mod.classifyCapability({ ...base, last_probe_at: new Date(now - 8 * 86_400_000).toISOString(), last_probe_ok: 1 }, now), "stale");
  assert.equal(mod.classifyCapability({ ...base, last_probe_at: "garbage", last_probe_ok: 1 }, now), "stale");
});

test("an unprobeable connector stays configured-unprobed, never probe-ok", () => {
  const facts = { configured: true, documented: true, probe_supported: false, last_probe_at: null, last_probe_ok: null };
  assert.equal(mod.classifyCapability(facts), "configured-unprobed");
});

test("matrixSummary counts every state", () => {
  const summary = mod.matrixSummary([
    { state: "probe-ok" }, { state: "probe-ok" }, { state: "stale" },
    { state: "documented-only" }, { state: "absent" }, { state: "configured-unprobed" },
  ]);
  assert.deepEqual(summary, {
    total: 6, "probe-ok": 2, "probe-failed": 0, stale: 1,
    "configured-unprobed": 1, "documented-only": 1, absent: 1,
  });
});

// --- breadcrumbs -----------------------------------------------------------
test("breadcrumb roll-up scores freshness and staleness", async () => {
  const now = Date.now();
  const kv = fakeKv({
    "cron:last_tick": JSON.stringify({ at: now - 60_000 }),
    "maint:last_run": JSON.stringify({ at: now - 30 * 3_600_000 }),
    "seq:last_run": "1234567890",
  });
  const crumbs = await mod.readinessBreadcrumbs({ EPHEMERAL: kv }, now);
  const cron = crumbs.find((c) => c.key === "cron:last_tick");
  assert.equal(cron.stale, false);
  const maint = crumbs.find((c) => c.key === "maint:last_run");
  assert.equal(maint.stale, true);
  const missing = crumbs.find((c) => c.key === "billing:last_reconcile");
  assert.equal(missing.present, false);
  assert.equal(missing.stale, true);
  const bare = crumbs.find((c) => c.key === "seq:last_run");
  assert.equal(bare.present, true);
});

// --- probe sweep -----------------------------------------------------------
test("the refresh is gated at 6h and skips a recent run", async () => {
  const kv = fakeKv({ "cap:last_probe": JSON.stringify({ at: Date.now() - 60_000 }) });
  const out = await mod.refreshCapabilityReadiness({ DB: fakeDb(), EPHEMERAL: kv });
  assert.equal(out.skipped, "recent");
  assert.equal(out.probed, 0);
});

test("a fresh sweep probes configured connectors and records failures without credentials", async () => {
  const calls = [];
  const kv = fakeKv();
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init?.headers });
    if (String(url).includes("api.brevo.com")) return new Response("nope", { status: 401 });
    if (String(url).includes("telegram.org")) return Response.json({ok:true, result:{is_bot:true}});
    return new Response("ok", { status: 200 });
  };
  const db = fakeDb();
  try {
    const out = await mod.refreshCapabilityReadiness({ DB: db, EPHEMERAL: kv });
    // Five read-only targets with valid fixture shapes. Slack stays unconfigured.
    assert.equal(out.probed, 5);
    assert.equal(out.ok, 4);
    assert.equal(out.failed, 1);
    assert.equal(out.unsupported, 1, "slack is configured-unprobed, not probed");
    assert.equal(calls.length, 5, "only the five probeable connectors fetch");

    const inserts = db.calls.filter((c) => /INSERT INTO capability_readiness/.test(c.sql));
    assert.equal(inserts.length, 7, "every catalogued connector gets a row");
    assert.equal(db.calls.filter((c) => /INSERT INTO capability_readiness/.test(c.sql) && c.params[0] === "linkedin").length, 1);
    const slackRow = db.calls.find((c) => /INSERT INTO capability_readiness/.test(c.sql) && c.params[0] === "slack");
    assert.equal(slackRow.params[4], 0, "an unconfigured connector is recorded as unsupported, not probed");
  } finally {
    delete globalThis.fetch;
  }
});

test("a network error is recorded as a probe failure, not a crash", async () => {
  const kv = fakeKv();
  globalThis.fetch = async () => { throw new Error("ECONNREFUSED"); };
  const db = fakeDb();
  try {
    const out = await mod.refreshCapabilityReadiness({ DB: db, EPHEMERAL: kv });
    assert.equal(out.failed, 5);
    assert.equal(out.ok, 0);
    const probe = db.calls.find((c) => /INSERT INTO capability_readiness/.test(c.sql) && c.params[0] === "x");
    assert.equal(probe.params[2], 0);
    assert.match(String(probe.params[3]), /ECONNREFUSED/);
    assert.equal(probe.params[4], 1, "the capability is documented even when the probe fails");
  } finally {
    delete globalThis.fetch;
  }
});

test("the matrix joins the readiness table with live credential presence", async () => {
  const kv = fakeKv({ "conn:x": "watch-me" });
  const db = fakeDb([
    {
      match: /FROM capability_readiness/,
      handle: () => ({
        results: [
          { capability: "x", last_probe_at: new Date().toISOString(), last_probe_ok: 1, last_error: null, documented: 1, probe_supported: 1, keystore: "kv" },
          { capability: "brevo", last_probe_at: null, last_probe_ok: null, last_error: null, documented: 1, probe_supported: 1, keystore: "kv" },
        ],
      }),
    },
  ]);
  const res = await mod.capabilityMatrix({ DB: db, EPHEMERAL: kv });
  const body = await readJson(res);
  assert.equal(body.summary["probe-ok"], 1);
  const x = body.connectors.find((c) => c.capability === "x");
  assert.equal(x.state, "probe-ok");
  assert.equal(x.configured, true);
  const brevo = body.connectors.find((c) => c.capability === "brevo");
  assert.equal(brevo.state, "configured-unprobed", "configured but never probed is not a claim of readiness");
  const slack = body.connectors.find((c) => c.capability === "slack");
  assert.equal(slack.configured, false);
  assert.equal(slack.documented, true);
  assert.equal(slack.state, "documented-only");
  assert.ok(Array.isArray(body.services), "the breadcrumb surfaces ride along");
});
test("identity checks require a valid result and redact transport errors", async t => {
  const old = globalThis.fetch;
  t.after(() => { globalThis.fetch=old; });
  for (const response of ["changed", "failed"]) {
    const db = fakeDb();
    const api = modWithCreds({ telegram: "123:fixture:-42" });
    globalThis.fetch = async (url, init) => {
      assert.equal(init.method,"GET");
      assert.equal(init.redirect,"manual");
      if (response === "failed") throw new Error("Request failed at " + url);
      return Response.json({ ok:false });
    };
    const result=await api.refreshCapabilityReadiness({ DB:db, EPHEMERAL:fakeKv() });
    assert.equal(result.failed,1);
    assert.equal(result.ok,0);
    assert.doesNotMatch(JSON.stringify(db.calls),/fixture|getMe|123:|telegram\.org/);
  }
});
test("future and unsupported readings cannot look successful", () => {
  const facts={ configured:true, documented:true, probe_supported:true, last_probe_ok:1,
                last_probe_at:new Date(20000).toISOString() };
  assert.equal(mod.classifyCapability(facts,10000),"stale");
  assert.equal(mod.classifyCapability({...facts,probe_supported:false},20001),"configured-unprobed");
});

test("every listed read capability matches the implemented methods", () => {
  const source = readCatalogue(new URL("../../marketing/public/connectors.json",import.meta.url),"utf8");
  const {connectors}=JSON.parse(source);
  for(const c of connectors) {
    const credential = c.id === "telegram" ? "123:fixture:-1" : "fixture";
    assert.equal(mod.probeSupport(c.id,credential).supported,Boolean(c.read_check),c.id);
  }
});
