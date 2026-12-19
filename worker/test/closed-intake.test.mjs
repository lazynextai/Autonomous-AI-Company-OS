import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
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

test("retired signup does not create users or start mail delivery", () => {
  const auth = readFileSync(new URL("../../dashboard/app/api/auth/route.ts", import.meta.url), "utf8");
  const signup = auth.split('if (action === "signup") {')[1].split('if (action === "verify")')[0];
  assert.match(signup, /status: 403/);
  assert.doesNotMatch(signup, /email\(|queryWorker|workerFetch|genToken|hashPassword/);
  assert.doesNotMatch(auth, /INSERT INTO users/i);
  assert.match(auth, /action === "login"/);
  assert.match(auth, /recoverMember/);
});
