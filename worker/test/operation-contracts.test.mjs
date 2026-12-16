import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeDb, fakeKv, fakeCtx, loadModule } from "./helpers/lift.mjs";

const { OPENAPI_SPEC: spec } = loadModule("openapi.ts", {}, ["OPENAPI_SPEC"]);
const { json, preflight } = loadModule("gateway.ts", {}, ["json", "preflight"]);

test("browser preflight covers every HTTP method in the published contract", () => {
  const response = preflight();
  const methods = new Set(response.headers.get("access-control-allow-methods").split(",").map(m => m.trim()));
  for (const [path, operations] of Object.entries(spec.paths)) {
    for (const verb of Object.keys(operations)) {
      if (verb !== "parameters") assert.ok(methods.has(verb.toUpperCase()), verb + " " + path);
    }
  }
});

test("the operator routes and the sandbox catalog carry explicit authorization requirements", () => {
  for (const [path, verb] of [
    ["/oauth/authorize", "post"], ["/health", "get"], ["/templates", "get"], ["/kv/get", "get"],
    ["/api/v1/billing/products", "get"], ["/api/v1/billing/products/{id}", "get"],
    ["/api/v1/billing/products/{id}", "patch"],
  ]) {
    assert.equal(spec.paths[path][verb]["x-internal"], true);
    assert.deepEqual(spec.paths[path][verb].security, [{internalAuth: []}]);
  }
  assert.equal(spec.paths["/oauth/authorize"].get, undefined);
});

test("authorization requires an operator, rejects malformed inputs and exchanges a code only once", async () => {
  const { handleOAuth } = loadModule("oauth.ts", { json }, ["handleOAuth"]);
  const env = { DB: fakeDb(), EPHEMERAL: fakeKv(), API_TOKEN: "fixture-only" };
  const request = (path, value, auth = true) => {
    const url = new URL(path, "https://example.invalid");
    const headers = auth ? { authorization: "Bearer " + env.API_TOKEN } : {};
    return handleOAuth(new Request(url, { method: "POST", headers, body: JSON.stringify(value) }), env, path, url);
  };
  assert.equal((await request("/oauth/authorize", {}, false)).status, 401);
  assert.equal((await request("/oauth/authorize", { scopes: [] })).status, 400);
  assert.equal(env.DB.calls.length, 0);
  const res = await request("/oauth/authorize", {});
  assert.equal(res.headers.get("cache-control"), "no-store");
  const code = (await res.json()).code;
  assert.ok(code);
  const payload = { grant_type: "authorization_code", code };
  const exchange = await request("/oauth/token", payload, false);
  assert.equal(exchange.headers.get("cache-control"), "no-store");
  assert.equal((await exchange.json()).scope, "read");
  assert.equal((await request("/oauth/token", payload, false)).status, 400);
});

test("a sandbox product update can return a bodyless success", async () => {
  const { handleBilling } = loadModule("billing.ts", {
    json,
    fetch: async (url, opts) => {
      assert.equal(url, "https://test.dodopayments.com/products/pdt_example");
      assert.equal(opts.method, "PATCH");
      return new Response(null, { status: 204 });
    },
  }, ["handleBilling"]);
  const route = "/api/v1/billing/products/pdt_example";
  const env = { API_TOKEN: "fixture-only", DODO_API_KEY: "test-only" };
  const req = new Request("https://example.invalid" + route, {
    method: "PATCH", headers: { authorization: "Bearer " + env.API_TOKEN }, body: '{"archived":true}',
  });
  const reply = await handleBilling(req, env, fakeCtx(), route);
  assert.equal(reply.status, 204);
  assert.equal(reply.body, null);
});
