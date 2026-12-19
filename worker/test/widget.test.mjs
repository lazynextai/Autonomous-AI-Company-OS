import test from "node:test";
import assert from "node:assert/strict";
import { fakeCtx, fakeDb, fakeKv, loadModule } from "./helpers/lift.mjs";

function harness(answer = async () => ({response: "Open the sample report."})) {
  const events = [], calls = [];
  const {handleWidget} = loadModule("widget.ts", {
    json: (body, status, headers) => Response.json(body, {status, headers}),
    publishToBus: async (_env, _ctx, channel, body) => events.push([channel, JSON.parse(body)]),
  }, ["handleWidget"]);
  const env = {
    EPHEMERAL: fakeKv(), DB: fakeDb(),
    AI: {run: async (_model, input) => { calls.push(input); return answer(); }},
  };
  const request = (path, init) => handleWidget(new Request("https://example.test" + path, init), env, fakeCtx(), path);
  const post = body => request("/api/v1/widget/chat", {method: "POST", body});
  return {events, calls, request, post, env};
}

test("public widget serves the API check and treats chat content as plain text", async () => {
  const {request} = harness();
  const response = await request("/widget.js");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  const script = await response.text();
  assert.doesNotThrow(() => new Function(script));
  assert.match(script, /API health check passed/);
  assert.doesNotMatch(script, /All systems operational|innerHTML|insertAdjacentHTML/);
});

test("bad chat input never calls AI or publishes to the company bus", async () => {
  const {post, calls, events} = harness();
  for (const body of ["{", "null", "{}", ...[{}, 3, null, "  ", "a".repeat(501)].map(text => JSON.stringify({text}))]) {
    assert.equal((await post(body)).status, 400);
  }
  assert.equal(calls.length, 0);
  assert.equal(events.length, 0);
});

test("one valid question produces one reply and one audit event", async () => {
  const {post, events, calls, env} = harness();
  env.DB = {prepare() { assert.fail("Public chat must not load private company notes"); }};
  const res = await post(JSON.stringify({text:"  Where should I start?  "}));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(await res.json(), {reply: "Open the sample report."});
  assert.deepEqual(events, [["widget.chat", {text:"Where should I start?", reply:"Open the sample report.", source:"widget"}]]);
  assert.equal(calls.length, 1);
  assert.match(calls[0].messages[0].content, /New customer access is closed/);
  assert.deepEqual(calls[0].messages.at(-1), {role:"user", content:"Where should I start?"});
});

test("unavailable, empty and non-text responses cannot masquerade as answers", async () => {
  for (const answer of [null, async () => ({}), async () => ({response: []}),
    async () => ({response: "  "}), async () => { throw new Error("provider diagnostic"); }]) {
    const {post, env} = harness(answer);
    if (answer === null) delete env.AI;
    const res = await post(JSON.stringify({text:"Where should I start?"}));
    assert.equal(res.status, 503);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual(await res.json(), {error:"No reply available."});
  }
});

test("the IP limit is checked before spending AI tokens or publishing", async () => {
  const {post, env, calls, events} = harness();
  env.EPHEMERAL = {get: async () => "10"};
  assert.equal((await post(JSON.stringify({text:"Example"}))).status, 429);
  assert.deepEqual(calls, []);
  assert.deepEqual(events, []);
});
