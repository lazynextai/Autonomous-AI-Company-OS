// The network is forbidden in this suite. All destinations and jobs are invented.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { fakeCtx, fakeDb, fakeKv, loadModule } from "./helpers/lift.mjs";

const caps = loadModule("capabilities.ts", {}, ["CONNECTOR_CAPABILITIES", "capabilityOf", "capabilityReport"]);
const handler = (scopes = "admin") => loadModule("services.ts", {
  ...caps, authorize: async () => ({ key: { id: 7, scopes } }),
  touchKey() {}, json: (body, status = 200) => Response.json(body, {status}),
  recordDispatchAudit: async () => {},
}, ["handleServices", "callConnector", "dispatchSocialPost", "dispatchScheduledPosts"]);
const hooks = loadModule("webhooks.ts", {}, ["fanOut"]);
const controls = loadModule("chat_pause.ts", {}, ["pausedChatUrl", "pausedChat", "eligibleForPosting"]);
const api = handler();
const example = {
  discord: "https://discord.com/api/webhooks/42/made-up-private-path",
  slack: "https://hooks.slack.com/services/made-up-private-path",
  telegram: "123:made-up-private-path:999",
  nostr: "1".repeat(64) + "|wss://relay.invalid/made-up-private-path",
};
const post = (env, path, payload, service = api) => service.handleServices(
  new Request("https://company.invalid" + path, {
    method: "POST", body: JSON.stringify(payload), headers: { "content-type": "application/json" },
  }), env, fakeCtx(), path,
);
const direct = id => "/api/v1/connectors/" + id;
const schedule = "/api/v1/social/posts";
const data = { text: "private example" };
const fakeChats = [
  "https://DISCORD.COM./api/webhooks/1/demo",
  "https://canary.discordapp.com/api/webhooks/1/demo",
  "https://hooks.slack.com:443/services/demo",
  "https://hooks.slack-gov.com/services/demo",
  "https://api.telegram.org/botDemo/sendMessage",
];
const safeUrl = "https://notify.example.invalid/event";
function network(t) {
  const attempts = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    attempts.push(String(url));
    throw new Error("Unexpected network use");
  });
  t.after(() => assert.deepEqual(attempts, []));
}
function empty() {
  // Named deliveries should stop before even requesting a credential.
  return { DB: fakeDb(), EPHEMERAL: { get: async () => assert.fail("unexpected lookup") } };
}
async function checkPaused(res) {
  assert.equal(res.status, 423);
  assert.deepEqual(await res.json(), { ok: false, paused: true, error: "Company chat delivery is paused." });
}

for (const [name, credential] of Object.entries(example)) {
  test(name + " direct sends and schedules stop before settings, counters or writes", async t => {
    network(t);
    const env = empty();
    await checkPaused(await post(env, direct(name), data));
    await checkPaused(await post(env, schedule, { ...data, connector: name.toUpperCase() }));
    assert.equal(env.DB.calls.length, 0);
    const internal = await api.callConnector(env, name, credential, data);
    assert.equal(internal.status, 423);
    assert.equal(internal.ok, false);
    assert.doesNotMatch(JSON.stringify(internal), /private/);
  });
  test(name + " keeps the offline preview available without using live credentials", async t => {
    network(t);
    const env = { DB: fakeDb(), EPHEMERAL: fakeKv({ ["conn:" + name]: credential }) };
    const res = await post(env, direct(name), { ...data, dry_run: true });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.preview_ok, true);
    assert.doesNotMatch(JSON.stringify(body), /made-up-private-path/);
    assert.equal((await post(env, direct(name), { ...data, dry_run: "true" })).status, 400);
    assert.equal((await post(env, direct(name), data, handler("read"))).status, 403);
  });
}
test("incoming addresses to the same services cannot be used for sends or scheduled work", async t => {
  network(t);
  for (const url of fakeChats) {
    const cred = url + "|example-bearer";
    const env = { DB: fakeDb(), EPHEMERAL: fakeKv({ "conn:webhook": cred }) };
    await checkPaused(await post(env, direct("webhook"), data));
    await checkPaused(await post(env, schedule, { ...data, connector: "webhook" }));
    assert.equal((await api.callConnector(env, "webhook", cred, data)).status, 423);
    assert.deepEqual(env.DB.calls, []);
  }
});
test("matching looks at the host only and leaves unrelated destinations and scheduling alone", async t => {
  network(t);
  const env = { DB: fakeDb(), EPHEMERAL: fakeKv({ "conn:webhook": safeUrl }) };
  for (const value of [safeUrl, safeUrl + "/discord.com", "https://notslack.com/", "https://discord.com.example.invalid/", "https://example.invalid/?query=api.telegram.org"]) {
    assert.equal(controls.pausedChatUrl(value), false);
  }
  for (const name of ["mattermost", "webhook", "x", "teams"]) {
    assert.equal(controls.pausedChat(name), false);
    const res = await post(env, schedule, { connector: name, ...data });
    assert.equal(res.status, 201);
  }
});
test("registered chat callbacks record local holds only and omit message and link contents", async t => {
  network(t);
  const endpoints = fakeChats.map((url, idx) => ({url, channels: "*", id: idx + 1, secret: "fake"}));
  const DB = fakeDb([{ match: /SELECT \* FROM webhook_endpoints/, handle: () => ({results: endpoints}) }]);
  const work = [];
  await hooks.fanOut({DB}, {waitUntil(p) {work.push(p);}}, "topic", "m1", "invented secret");
  await Promise.all(work);
  const logs = DB.calls.filter(q => q.sql.startsWith("INSERT INTO webhook_deliveries"));
  assert.equal(logs.length, endpoints.length);
  logs.forEach(({params}, index) => assert.deepEqual(params, [index + 1, "topic", "m1", null, "Company chat delivery is paused."]));
});

// Exercise the production SQL rather than assuming an UPDATE filter works.
function memoryQueue(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("CREATE TABLE social_posts (id INTEGER PRIMARY KEY, connector TEXT, payload TEXT, status TEXT, attempts INTEGER, run_at INTEGER, created_at INTEGER, last_error TEXT, posted_at INTEGER)");
  const add = (name, status="queued", body='{"text":"preserve me"}') => Number(db.prepare("INSERT INTO social_posts(connector,payload,status,attempts,run_at,created_at) VALUES (?,?,?,0,1,1)").run(name, body, status).lastInsertRowid);
  const all = () => db.prepare("SELECT * FROM social_posts ORDER BY id").all();
  const DB = { prepare(sql) {
    const stmt = db.prepare(sql);
    let params = [];
    return {
      bind(...p) { params = p; return this; },
      async first() { return stmt.get(...params) ?? null; },
      async all() { return { results: stmt.all(...params) }; },
      async run() { return { meta: stmt.run(...params) }; },
    };
  }};
  return {DB, add, all};
}
for (const kind of ["chat", "ordinary", "unavailable"]) {
  test("paused rows stay intact, no retries or starvation, generic setting " + kind, async t => {
    network(t);
    const q = memoryQueue(t);
    const held = [];
    for (let n=0; n<24; n++) held.push(q.add(["telegram", "discord", "slack", "nostr"][n%4]));
    q.add("slack", "posting");
    q.add(" NOSTR ", "posting");
    q.add("telegram", "cancelled");
    const endpoint = q.add("webhook");
    if (kind !== "ordinary") held.push(endpoint);
    const unrelated = q.add("teams");
    const before = q.all();
    const sent = [];
    const env = { DB: q.DB, SOCIAL_QUEUE: { send: async x => sent.push(x.post_id) }, EPHEMERAL: {get: async key => {
      if (key === "conn:teams") return safeUrl;
      assert.equal(key, "conn:webhook");
      if (kind === "unavailable") throw new Error("no decision available");
      return kind === "chat" ? example.discord : safeUrl;
    }} };
    for (const id of held) assert.equal(await api.dispatchSocialPost(env, id), "skipped");
    await api.dispatchScheduledPosts(env);
    assert.deepEqual(sent, kind === "ordinary" ? [endpoint, unrelated] : [unrelated]);
    assert.deepEqual(q.all(), before);
  });
}
test("without a queue binding the scheduled sweep also leaves held work untouched", async t => {
  network(t);
  const q = memoryQueue(t);
  for (const id of Object.keys(example)) q.add(id);
  const before = q.all();
  assert.deepEqual(await api.dispatchScheduledPosts({DB:q.DB}), {posted:0, failed:0});
  assert.deepEqual(q.all(), before);
});


test("ambiguous and mixed platform requests stop before any action and old broadcasts stay intact", async t => {
  network(t);
  const q = memoryQueue(t);
  const env = { DB:q.DB, EPHEMERAL: fakeKv({ "conn:teams":safeUrl }) };
  for (const platforms of [undefined, "", [], ["all"], ["*"], "x", ["x","DiSCOrd"], ["slack"], ["telegram"], ["reddit","NoStR"], ["x,slack"], [null], [7]]) {
    await checkPaused(await post(env, direct("ayrshare"), { ...data, platforms }));
    await checkPaused(await post(env, schedule, { ...data, connector:"ayrshare", platforms }));
    assert.equal((await api.callConnector(env,"ayrshare","example",{ ...data, platforms })).status,423);
    q.add("ayrshare", "queued", JSON.stringify({ ...data, platforms }));
  }
  q.add("ayrshare", "queued", "unreadable");
  const held = q.all();
  for (const row of held) assert.equal(await api.dispatchSocialPost(env, row.id), "skipped");
  const first = q.add("ayrshare", "queued", JSON.stringify({ ...data, platforms:["twitter"] }));
  const second = q.add("teams");
  const jobs = [];
  await api.dispatchScheduledPosts({ ...env, SOCIAL_QUEUE:{ send: async msg => jobs.push(msg.post_id) } });
  assert.deepEqual(jobs,[first, second]);
  assert.deepEqual(q.all().slice(0,held.length),held);
  const saved = await post(env, schedule, { ...data, connector:"ayrshare", platforms:["reddit","pinterest"] });
  assert.equal(saved.status,201);
  assert.deepEqual(JSON.parse(q.all().at(-1).payload).platforms, ["reddit","pinterest"]);
});

for (const name of Object.keys(example)) {
  test("a relay resolving to " + name + " cannot partially post or warm any other service", async t => {
    const actions = [];
    t.mock.method(globalThis, "fetch", async (url, init) => {
      actions.push([String(url),init?.method]);
      return Response.json([{ id:"a", identifier:"wordpress", internalId:"https://example.invalid" },
        { id:"b", provider:name }, { id:"c", identifier:"listmonk" }]);
    });
    for (const ids of ["*","a,b","b","a,unknown"]) {
      const response = await api.callConnector(empty(),"postiz","made-up|"+ids+"|https://relay.invalid",data);
      assert.equal(response.status,423);
      assert.equal(response.ok,false);
    }
    assert.deepEqual(actions,Array(4).fill(["https://relay.invalid/public/v1/integrations","GET"]));
  });
}
test("an explicit ordinary audience stays selected and disabled channels are not included", async t => {
  const actions = [];
  t.mock.method(globalThis,"fetch",async (url,init) => {
    actions.push([init?.method,init?.body && JSON.parse(init.body)]);
    return Response.json(init.method==="GET"
      ? [{id:"a",identifier:"linkedin"},{id:"b",identifier:"slack",disabled:true}] : {ok:true});
  });
  const args = [empty(), "postiz", "made-up|*|https://relay.invalid"];
  assert.equal((await api.callConnector(...args, data)).ok,true);
  for (const type of ["discord", "NoStR"]) {
    assert.equal((await api.callConnector(...args, {...data,settings:{__type:type}})).status,423);
  }
  assert.equal((await api.callConnector(empty(),"ayrshare","made-up",{...data,platforms:["reddit"]})).ok,true);
  assert.deepEqual(actions.map(x => x[0]),["GET","POST","GET","GET","POST"]);
  assert.deepEqual(actions[1][1].posts.map(p=>p.integration.id),["a"]);
  assert.deepEqual(actions[4][1].platforms,["reddit"]);
});
test("alternate endpoint host cannot deliver even under a different connector name", async t => {
  network(t);
  for (const url of fakeChats) assert.equal((await api.callConnector(empty(),"teams",url,data)).status,423);
});

test("callbacks do not forward the body or secrets to a redirect", async t => {
  const calls = [];
  t.mock.method(globalThis,"fetch",async (url,init) => {
    calls.push([String(url),init.redirect]);
    return new Response(null,{status:307,headers:{Location:example.discord}});
  });
  for (const name of ["webhook","teams","mattermost"]) {
    const result = await api.callConnector(empty(),name,safeUrl,data);
    assert.equal(result.ok,false);
    assert.equal(result.status,307);
    assert.doesNotMatch(JSON.stringify(result),/made-up/);
  }
  const DB=fakeDb([{match:/SELECT \* FROM webhook_endpoints/,handle:()=>({results:[{id:71,url:safeUrl,channels:"*",secret:"fake"}]})}]);
  const work = [];
  await hooks.fanOut({DB},{waitUntil(p){work.push(p);}},"demo","example","invented message");
  await Promise.all(work);
  assert.deepEqual(calls,Array(4).fill([safeUrl,"manual"]));
  assert.deepEqual(DB.calls.at(-1).params,[71,"demo","example",307,"Callback redirect held for review."]);
});
test("alternate hook settings cannot route to a paused chat, unrelated work remains due",async t=>{
  network(t);
  const q = memoryQueue(t);
  const env = { DB:q.DB, EPHEMERAL:fakeKv({"conn:teams":example.discord,"conn:mattermost":example.slack,"conn:matrix":"https://api.telegram.org|example|fake","conn:webhook":safeUrl}) };
  for (const name of ["teams","mattermost","matrix"]) {
    await checkPaused(await post(env,direct(name),data));
    await checkPaused(await post(env,schedule,{ ...data,connector:name }));
    assert.equal(await api.dispatchSocialPost(env,q.add(name)),"skipped");
  }
  const allowed=q.add("webhook");
  const before=q.all();
  const jobs=[];
  await api.dispatchScheduledPosts({...env,SOCIAL_QUEUE:{send:async msg=>jobs.push(msg.post_id)}});
  assert.deepEqual(jobs,[allowed]);
  assert.deepEqual(q.all(),before);
});
