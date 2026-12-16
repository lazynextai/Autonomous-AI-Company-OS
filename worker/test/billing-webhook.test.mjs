import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { fakeCtx, fakeDb, fakeKv, loadModule } from "./helpers/lift.mjs";

const { handleBilling } = loadModule("billing.ts", {
  json: (body, status) => Response.json(body, { status }),
  fetch: () => { throw Error("A local event must not contact a provider."); },
}, ["handleBilling"]);

const path = "/api/v1/billing/webhook";
const body = JSON.stringify({
  type: "subscription.active",
  data: { subscription_id: "fixture", customer: { email: "test@example.invalid" }, metadata: { plan: "pro" } },
});

function example() {
  const bytes = randomBytes(32);
  const secret = "whsec_" + bytes.toString("base64");
  const env = { DB: fakeDb(), EPHEMERAL: fakeKv(), DODO_WEBHOOK_SECRET: secret };
  async function deliver(options = {}) {
    const id = options.id ?? "fixture";
    const content = options.body ?? body;
    const ts = String(Math.floor(Date.now() / 1000) + (options.offset ?? 0));
    const mac = createHmac("sha256", bytes).update([id, ts, content].join(".")).digest("base64");
    const headers = {
      "webhook-id": id, "webhook-timestamp": ts,
      "webhook-signature": options.signature ?? "v1," + mac,
    };
    const req = new Request("https://example.invalid" + path, {
      method: "POST", headers, body: options.sent ?? content,
    });
    return handleBilling(req, env, fakeCtx(), path);
  }
  return { env, secret, deliver };
}

test("billing event verification is unavailable without a signing key", async () => {
  const { env, deliver } = example();
  delete env.DODO_WEBHOOK_SECRET;
  assert.equal((await deliver()).status, 503);
  assert.equal(env.EPHEMERAL.map.size, 0);
  assert.equal(env.DB.calls.length, 0);
});

test("unverified events do not change sandbox billing or record completion", async () => {
  const { env, deliver } = example();
  for (const option of [{ signature: "" }, { signature: "v1,invalid" }, { id: "" },
      { offset: -600 }, { offset: 600 }, { sent: body + " " }]) {
    assert.equal((await deliver(option)).status, 401);
  }
  assert.equal(env.EPHEMERAL.map.size, 0);
  assert.equal(env.DB.calls.length, 0);
});

test("a malformed verified event can be corrected without a false duplicate", async () => {
  const { env, deliver } = example();
  for (const invalid of ["{", "null", "{}", '{"type":"example","data":{"customer":{"email":42}}}']) {
    assert.equal((await deliver({ body: invalid })).status, 400);
  }
  assert.equal(env.EPHEMERAL.map.size, 0);
  assert.equal((await deliver()).status, 200);
  assert.equal(await env.EPHEMERAL.get("license:test@example.invalid"), "pro");
  const calls = env.DB.calls.length;
  assert.ok(calls > 0);
  assert.equal((await (await deliver()).json()).deduped, true);
  assert.equal(env.DB.calls.length, calls);
});

test("a newly registered signing key works alongside the configured one", async () => {
  const { env, secret, deliver } = example();
  env.DODO_WEBHOOK_SECRET = "whsec_" + randomBytes(32).toString("base64");
  await env.EPHEMERAL.put("dodo:webhook_secret", secret);
  assert.equal((await deliver()).status, 200);
});

test("a failed state write leaves the delivery eligible for retry", async () => {
  const { env, deliver } = example();
  const write = env.EPHEMERAL.put;
  env.EPHEMERAL.put = async () => { throw Error("Temporarily unavailable"); };
  await assert.rejects(deliver(), /Temporarily unavailable/);
  assert.equal(await env.EPHEMERAL.get("whseen:fixture"), null);
  env.EPHEMERAL.put = write;
  assert.equal((await deliver()).status, 200);
  assert.equal((await (await deliver()).json()).deduped, true);
});

test("list endpoints distinguish a missing test provider from a failed connection", async () => {
  const env = { API_TOKEN: "test-only" };
  for (const name of ["subscriptions", "discounts", "webhooks"]) {
    const route = "/api/v1/billing/" + name;
    const req = new Request("https://example.invalid" + route, { headers: { authorization: "Bearer " + env.API_TOKEN } });
    const res = await handleBilling(req, env, fakeCtx(), route);
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, "Test billing service unavailable");
  }
});
