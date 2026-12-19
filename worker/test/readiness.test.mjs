import { readFileSync as readCatalogue } from "node:fs";
// Capability / readiness matrix (roadmap P3) — honest states, zero-side-effect
// probe targets, the 6h refresh gate, and the breadcrumb roll-up. The probe
// loop itself is only ever exercised with stubbed fetch; no live probes in CI.
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, fakeDb, fakeKv, readJson } from "./helpers/lift.mjs";

const jsonFn = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

const readers = loadModule("connector_checks.ts", {}, [
  "probeFor", "isAuthenticated", "isXAuth1Quad", "executeRead", "readErrors", "setupReason",
]);
const stubServices = {
  ...readers,
  CONNECTOR_IDS: ["x", "brevo", "github", "gitlab", "telegram", "linkedin", "slack"],
  connCred: async (_env, id) => (id === "slack" ? null : id === "telegram" ? "123:fixture:-5" : id === "linkedin" ? "" : "fixture-" + id),
  brevoCred: async () => ({ from: "support@lazynext.com", key: "k" }),
};

const mod = loadModule(
  "readiness.ts",
  { json: jsonFn, ...stubServices },
  [
    "STALE_MS", "probeFor", "classifyCapability", "matrixSummary", "readinessBreadcrumbs",
    "refreshCapabilityReadiness", "capabilityMatrix", "probeSupport", "isXAuth1Quad", "checkCapability",
  ],
);

// --- probe targets ---------------------------------------------------------
test("probe targets are read-only GETs that never touch a credential store", () => {
  assert.ok(mod.probeFor("x", "tok").url.startsWith("https://"));
  assert.ok(mod.probeFor("brevo", "k").url.includes("api.brevo.com"));
  assert.ok(mod.probeFor("github", "t").headers["user-agent"] === "lazynext-readiness-probe");
  assert.equal(mod.probeFor("slack", ""), null, "a write-only connector has no probe");
  assert.equal(mod.probeFor("linkedin", "x").url, "https://api.linkedin.com/v2/userinfo");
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

function modWithCreds(map, exportNames = ["probeFor", "probeSupport", "isXAuth1Quad", "checkCapability", "refreshCapabilityReadiness", "capabilityMatrix"]) {
  return loadModule(
    "readiness.ts",
    {
      ...readers, json: jsonFn,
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

  assert.equal(mod.probeFor("x", X_QUAD).headers.authorization, undefined);
  assert.equal(mod.probeFor("x", "ck|cs|at"), null);
  assert.equal(mod.probeSupport("x", X_QUAD).supported, true);
  // The bearer form is still probed, against the authenticated user (no hardcoded handle).
  const bearer = mod.probeFor("x", X_BEARER);
  assert.equal(bearer.url, "https://api.x.com/2/users/me");
  assert.equal(bearer.headers.authorization, `Bearer ${X_BEARER}`);
  assert.equal(mod.probeSupport("x", X_BEARER).supported, true);
});

test("a complete X quad signs GET without putting either secret in the request", async t => {
  const old = globalThis.fetch;
  t.after(() => { globalThis.fetch = old; });
  let sent;
  globalThis.fetch = async (url, init) => {
    sent = {url, ...init};
    return Response.json({data: {id:"1"}});
  };
  const db = fakeDb();
  const api = modWithCreds({x: "consumer|secret-one|access|secret-two"});
  const out = await api.refreshCapabilityReadiness({ DB: db, EPHEMERAL: fakeKv() });
  assert.equal(out.ok, 1);
  assert.equal(sent.method, "GET");
  assert.equal(sent.redirect, "manual");
  assert.equal(sent.url, "https://api.x.com/2/users/me");
  assert.match(sent.headers.authorization, /^OAuth .*oauth_signature="/);
  assert.doesNotMatch(JSON.stringify([sent,db.calls]), /secret-one|secret-two|Bearer/);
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
  assert.equal(x.probe_supported, true);
  assert.equal(x.last_probe_ok, null, "the pre-fix verdict does not survive");
  assert.equal(x.last_probe_at, null);
  assert.equal(x.last_error, null);
  assert.match(x.next_step,/current configuration/);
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
    "ledger:last_build": "1234567890",
  });
  const crumbs = await mod.readinessBreadcrumbs({ EPHEMERAL: kv }, now);
  const cron = crumbs.find((c) => c.key === "cron:last_tick");
  assert.equal(cron.stale, false);
  const maint = crumbs.find((c) => c.key === "maint:last_run");
  assert.equal(maint.stale, true);
  const missing = crumbs.find((c) => c.key === "billing:last_reconcile");
  assert.equal(missing.present, false);
  assert.equal(missing.stale, true);
  assert.ok(!crumbs.some((c) => c.key === "seq:last_run"));
  const bare = crumbs.find((c) => c.key === "ledger:last_build");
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
    if (String(url).includes("telegram.org")) return Response.json({ok:true, result:{is_bot:true,id:123}});
    return Response.json({ id: 1, data: { id: "user" } });
  };
  const db = fakeDb();
  try {
    const out = await mod.refreshCapabilityReadiness({ DB: db, EPHEMERAL: kv });
    // Five read-only targets with valid fixture shapes. Slack stays unconfigured.
    assert.equal(out.probed, 5);
    assert.equal(out.ok, 4);
    assert.equal(out.failed, 1);
    assert.equal(out.unsupported, 0);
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

test("the matrix authenticates saved verdicts, evicts replaced credentials and never leaks signatures", async t => {
  const keys = { x: X_BEARER, github: null, teams: "https://never.invalid/hook", slack: null };
  const api = modWithCreds(keys);
  const kv = fakeKv({ "conn:x": X_BEARER });
  const table = new Map();
  const db = fakeDb([
    { match: /INSERT INTO capability_readiness/, handle: (_sql, [capability,last_probe_at,last_probe_ok,last_error,,,]) => {
      table.set(capability, {capability,last_probe_at,last_probe_ok,last_error,keystore:"kv"});
    }},
    { match: /FROM capability_readiness/, handle: () => ({results:[...table.values()]}) },
  ]);
  const env = {DB:db,EPHEMERAL:kv,API_TOKEN:"test-only-marker"};
  const old = globalThis.fetch;
  t.after(() => { globalThis.fetch = old; });
  let attempts = 0;
  globalThis.fetch = async () => { attempts++; return Response.json({data:{id:1}}); };
  await api.refreshCapabilityReadiness(env);
  const matrix = async () => readJson(await api.capabilityMatrix(env));
  const body = await matrix();
  assert.equal(body.summary["probe-ok"],1);
  assert.equal(body.connectors[0].state,"probe-ok");
  assert.equal(body.connectors[2].state,"configured-unprobed");
  assert.equal(body.connectors[3].state,"documented-only");
  assert.ok(Array.isArray(body.services));
  assert.doesNotMatch(JSON.stringify(body), /test-only-marker|signature|user-access-token|never.invalid/);
  assert.equal((await api.checkCapability(env,{capability:"x",url:"bad"})).status,400);
  assert.equal((await api.checkCapability(env,{capability:"no"})).status,400);
  assert.equal((await readJson(await api.checkCapability(env,{capability:"x"}))).cached,true);
  assert.equal(attempts,1);
  keys.x = "replacement";
  assert.equal((await matrix()).connectors[0].state,"configured-unprobed");
  assert.equal((await readJson(await api.checkCapability(env,{capability:"x"}))).cached,false);
  assert.equal(attempts,2);
  assert.equal((await matrix()).connectors[0].state,"probe-ok");
  const name = [...kv.map.keys()].find(k => k.startsWith("cap:read:"));
  const tampered = JSON.parse(kv.map.get(name));
  tampered.error="secret-text";
  await kv.put(name,JSON.stringify(tampered));
  assert.equal((await matrix()).connectors[0].state,"configured-unprobed");
  assert.doesNotMatch(JSON.stringify(await matrix()),/secret-text/);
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


const profile = "11111111-1111-4111-8111-111111111111";
const sid = "AC" + "a".repeat(32);
const ident = { id: "1" };
const fixture = {
  x: [X_QUAD, { data: ident }],
  linkedin: ["credential:urn:li:organization:1", { sub: "1" }],
  tiktok: ["credential", { error:{code:"ok"}, data:{user:{open_id:"1"}} }],
  snapchat: ["credential:" + profile, { request_status:"SUCCESS", public_profiles:[{public_profile:{id:profile}}] }],
  facebook: ["credential:1", ident], instagram: ["credential:1", ident],
  whatsapp: ["credential:1", ident], threads: ["credential:1", ident],
  meta: ["credential:1", {id:"act_1"}],
  bluesky: ["fixture.test:private", {handle:"fixture.test",did:"did:plc:test"}],
  mastodon: ["mstdn.social:credential", ident],
  pinterest: ["credential:1", ident],
  vk: ["credential:-1", {response:[ident]}],
  youtube: ["credential", {items:[ident]}],
  gmb: ["credential:accounts/2/locations/1", {name:"locations/1"}],
  discord: ["https://discord.com/api/webhooks/1/credential", ident],
  slack: ["xoxb-test:channel", {ok:true,user_id:"1"}],
  telegram: ["1:credential:-42",{ok:true,result:{is_bot:true,id:1}}],
  matrix: ["https://matrix.org|!room:srv|credential",{user_id:"1"}],
  mattermost: ["https://mattermost.lazynext.com/hooks/private",{status:"OK"}],
  zulip: ["https://lazynext.zulipchat.com|bot@example.invalid|credential",{result:"success",user_id:1}],
  viber: ["credential",{status:0,id:"1"}],
  line: ["credential",{userId:"1"}],
  devto: ["credential",ident],
  hashnode: ["credential:pub",{data:{me:ident}}],
  wordpress: ["https://blog.lazynext.com|user|credential",ident],
  github: ["credential",ident], gitlab: ["credential",ident],
  tumblr: ["credential:sample.tumblr.com",{meta:{status:200},response:{user:{blogs:[{name:"sample"}]}}}],
  ghost: ["https://ghost.lazynext.com|"+"a".repeat(24)+":"+"b".repeat(64), {posts:[],meta:{pagination:{}}}],
  beehiiv: ["credential:pub_123",{data:{id:"pub_123"}}],
  lemmy: ["https://lemmy.cafe|user|private",{person_view:{person:{name:"user"}}}],
  listmonk: ["https://listmonk.lazynext.com|bot|credential|1",{data:ident}],
  ayrshare: ["credential",{activeSocialAccounts:["gmb","private-name","linkedin"]}],
  postiz: ["credential|1|https://postiz.lazynext.com/api",[{id:"1",identifier:"reddit"}]],
  letmepost: ["credential|1",{accounts:[{id:"1",platform:"tiktok"}]}],
  buffer: ["credential:channel",{data:{account:{organizations:[ident]}}}],
  twilio: [sid+":credential:+123",{sid,status:"active"}],
  brevo: ["credential",{userId:"1"}],
  signwell: ["test:credential",{email:"user@example.invalid"}],
};
const catalogue = JSON.parse(readCatalogue(new URL("../../marketing/public/connectors.json",import.meta.url),"utf8"));

test("the public catalogue covers the implemented checks and discloses public-only reads", () => {
  assert.deepEqual(catalogue.connectors.filter(row=>row.read_check).map(row=>row.id), Object.keys(fixture).sort());
  for (const {id,read_check} of catalogue.connectors) {
    const cred = fixture[id]?.[0] ?? "https://never.invalid/hook";
    const p = mod.probeFor(id,cred);
    assert.equal(!!p,!!read_check,id);
    assert.equal(mod.probeSupport(id,cred).supported, !!read_check && !/only/.test(read_check), id);
  }
});

for (const [name,[cred,body]] of Object.entries(fixture)) {
  test(`${name} requires an expected response, never follows redirects or forwards provider text`,async t=>{
    const old=globalThis.fetch;
    t.after(()=>{ globalThis.fetch=old; });
    const p=mod.probeFor(name,cred);
    let init;
    globalThis.fetch=async (url,args)=>{ init=args; return Response.json(body); };
    const out=await readers.executeRead(name,p);
    assert.equal(out.ok,true);
    assert.equal(init.redirect,"manual");
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(new URL(p.url).protocol,"https:");
    assert.doesNotMatch(JSON.stringify(out),/private|credential|example\.invalid/);
    assert.equal(new Headers(init.headers).has("cookie"),false);
    if(["profile","service"].includes(p.scope)) {
      assert.doesNotMatch(JSON.stringify([p.url,init.headers]),/private|authorization/);
    }
    if(["hashnode","buffer","viber"].includes(name)) {
      assert.equal(init.method,"POST");
      if(name!=="viber")assert.match(JSON.parse(init.body).query,/^query /);
      else assert.equal(init.body,"{}");
    } else assert.equal(init.method,"GET");
    for(const r of [Response.json({}),Response.json({error:"private diagnostic"}),new Response("",{status:302}),
      new Response("<html>private access denied</html>")]){
      globalThis.fetch=async()=>r;
      const bad=await readers.executeRead(name,p);
      assert.equal(bad.ok,false);
      assert.doesNotMatch(JSON.stringify(bad),/private|credential/);
    }
  });
}

test("malformed, session-based, relayed and out-of-installation credentials cannot become request destinations",()=>{
  for(const [id,value] of [
    ["teams","https://never.invalid/hook"], ["webhook","https://never.invalid/hook"],
    ["bluesky","bad/test:password"], ["hashnode","eyJ.eyJ.session:pub"], ["medium","user|pass"],
    ["reddit","cookie:loid:community"], ["gmb","ayrshare"], ["pinterest","ayrshare"],
    ["gitlab","gitlab.example:token"], ["wordpress","https://blog.lazynext.com.bad|user|pw"],
    ["discord","https://discord.com.bad/api/webhooks/123/token"], ["telegram","1:bad/host:123"],
    ["facebook","token:../me"], ["github","api\r\nbad"], ["postiz","key|*|https://other.invalid"],
    ["nostr","b".repeat(64)], ["x","a|b||d"], ["slack","https://hooks.slack.com/services/fake"],
  ]) assert.equal(mod.probeFor(id,value),null,id);
});

test("a public result, a disabled link, a Google scope error and a revoked grant stay distinct",async t=>{
  const old=globalThis.fetch;
  t.after(()=>{globalThis.fetch=old;});
  const p=mod.probeFor("postiz","credential|*");
  globalThis.fetch=async()=>Response.json([{id:"123",identifier:"linkedin",disabled:true}]);
  assert.equal((await readers.executeRead("postiz",p)).ok,false);
  globalThis.fetch=async()=>Response.json([{id:"123",identifier:"linkedin"},{id:"5",identifier:"tiktok",disabled:true}]);
  assert.deepEqual((await readers.executeRead("postiz",p)).linked,["linkedin"]);
  const yt=mod.probeFor("youtube","1//fixture:fixture-app:fixture-secret");
  globalThis.fetch=async()=>Response.json({error:"secret"},{status:400});
  assert.equal((await readers.executeRead("youtube",yt)).error,"Grant unavailable");
  globalThis.fetch=async url=>url.includes("oauth2.")?Response.json({access_token:"local-only"}):
    Response.json({error:{errors:[{reason:"insufficientPermissions"}]}},{status:403});
  assert.equal((await readers.executeRead("youtube",yt)).error,"Insufficient scope");
  globalThis.fetch=async()=>Response.json({id:"123",data:"a".repeat(300000)});
  assert.equal((await readers.executeRead("github",mod.probeFor("github","fixture"))).ok,false);
});

test("scheduled renewal checks only the new credential and preserves the full sweep deadline", async t => {
  const old = globalThis.fetch;
  t.after(() => { globalThis.fetch = old; });
  const keys = { x: "first-token", github: "unchanged" };
  const api = modWithCreds(keys);
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push([url,init.headers.authorization]);
    return Response.json(url.includes("github") ? {id: 1,login:"test"} : {data:{id:"1"}});
  };
  const kv = fakeKv();
  const env = {DB:fakeDb(),EPHEMERAL:kv,API_TOKEN:"fixture-internal"};
  await api.refreshCapabilityReadiness(env);
  const last = await kv.get("cap:last_probe");
  calls.length = 0;
  keys.x = "replacement-token";
  const run = await api.refreshCapabilityReadiness(env, ["unknown","x","x"]);
  assert.equal(run.probed,1);
  assert.equal(run.ok,1);
  assert.deepEqual(calls, [["https://api.x.com/2/users/me","Bearer replacement-token"]]);
  assert.equal(await kv.get("cap:last_probe"),last);
  assert.equal((await api.refreshCapabilityReadiness(env)).skipped, "recent");
  assert.equal((await readJson(await api.checkCapability(env, { capability:"x" }))).cached, true);
  assert.equal(calls.length,1);
});

test("Listmonk distinguishes a missing target from a rejected credential without changing lists", async t => {
  const old = globalThis.fetch;
  t.after(() => { globalThis.fetch = old; });
  const plan = readers.probeFor("listmonk",fixture.listmonk[0]);
  for (const [status, catalog, error] of [[400,200,"Target unavailable"], [404,403,"HTTP 404"], [401,200,"HTTP 401"]]) {
    const urls = [];
    globalThis.fetch = async (url,init) => {
      urls.push(url);
      assert.equal(init.method,"GET");
      assert.equal(init.redirect,"manual");
      if (url===plan.url) return new Response(null,{status});
      return Response.json({data:{results:[{id:2,name:"private fixture"}]}},{status:catalog});
    };
    const verdict = await readers.executeRead("listmonk",plan);
    assert.deepEqual(verdict,{ok:false,error});
    assert.deepEqual(urls,[plan.url,...(status===401?[]:["https://listmonk.lazynext.com/api/lists?per_page=1"])]);
  }
});

test("VK code 5 is classified without echoing provider messages or assuming expiry", async t => {
  const old = globalThis.fetch;
  t.after(() => { globalThis.fetch = old; });
  for (const [message,error] of [["token expired","Token expired"],["private example","Authorization failed"]]) {
    globalThis.fetch = async () => Response.json({error:{error_code:5,error_msg:message}});
    const result = await readers.executeRead("vk",readers.probeFor("vk",fixture.vk[0]));
    assert.deepEqual(result,{ok:false,error});
  }
});

test("Ghost reports an uninitialized site separately and keeps the admin signature private", async t => {
  const old = globalThis.fetch;
  t.after(() => { globalThis.fetch = old; });
  const plan = readers.probeFor("ghost", fixture.ghost[0]);
  for (const [body, error] of [
    [{setup:[{status:false}]}, "Owner setup incomplete"],
    [{setup:[{status:true}]}, "HTTP 401"],
    [{setup:[{status:0}]}, "HTTP 401"],
    [null, "HTTP 401"],
  ]) {
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push([url, init.method, init.redirect, !!new Headers(init.headers).get("authorization")]);
      if (url === plan.url) return new Response(null, {status:401});
      return body ? Response.json(body) : new Response("unavailable", {status:503});
    };
    assert.deepEqual(await readers.executeRead("ghost", plan), {ok:false,error});
    assert.deepEqual(calls, [
      [plan.url, "GET", "manual", true],
      ["https://ghost.lazynext.com/ghost/api/admin/authentication/setup/", "GET", "manual", false],
    ]);
  }
});
