import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModule } from "./helpers/lift.mjs";

test("an old waiting list client receives 410 without reading input or touching storage", async () => {
  const {handlePublicApi} = loadModule("public_api.ts", {
    json: (value, status = 200) => Response.json(value, {status}),
  }, ["handlePublicApi"]);
  const noAccess = new Proxy({}, {get() { throw new Error("no storage or services expected"); }});
  for (const body of ['{"email":"example@example.invalid"}', 'invalid', '']) {
    const path = "/api/v1/waitlist";
    const request = new Request("https://example.invalid" + path, {method: "POST", body});
    const response = await handlePublicApi(request, noAccess, noAccess, path);
    assert.equal(response.status, 410);
    assert.equal(request.bodyUsed, false);
    assert.deepEqual(await response.json(), {error: "The waiting list is closed. No address was saved."});
  }
});

test("paused member actions reject even malformed requests before reading any input", async () => {
  const { POST } = loadModule("../../dashboard/app/api/auth/route.ts", {}, ["POST"]);
  const actions = ["signup", "login", "forgot", "verify", "reset", "unknown"];
  for (const body of [...actions.map(action => JSON.stringify({ action })), "invalid", ""]) {
    const request = new Request("https://example.invalid/api/auth", { method: "POST", body });
    const response = await POST(request);
    assert.equal(request.bodyUsed, false);
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(response.headers.has("Set-Cookie"), false);
    assert.match((await response.json()).error, /New accounts are closed.*paused/);
  }
});
