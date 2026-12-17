import test from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "./helpers/lift.mjs";

const { guardSetup } = loadModule("../../ops/ghost/src/setup.ts", {}, ["guardSetup"]);
const setup = "/ghost/api/admin/authentication/setup/";
const request = (method, path) => new Request("https://blog.example.invalid" + path, { method });

test("public Ghost setup stays closed on an uninitialized container", async () => {
  for (const path of [setup, setup.slice(0, -1), setup+"?next=1", setup.toUpperCase(),
    setup.replace("/admin/", "/v5/admin/"), setup.replace("/setup", "//setup")]) {
    const response = guardSetup(request("POST", path));
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await response.json(), {error:"Public setup is disabled."});
  }
  const options = guardSetup(request("OPTIONS", setup));
  assert.equal(options.status, 204);
  assert.equal(options.headers.get("X-Lazynext-Setup-Policy"), "private");
  assert.ok(!options.headers.get("Allow").includes("POST"));
});

test("the policy leaves status, signed updates, publishing and reader requests with Ghost", () => {
  for (const [method, path] of [
    ["GET", setup], ["HEAD", setup], ["PUT", setup], ["POST", "/ghost/api/admin/posts/"],
    ["POST", "/ghost/api/admin/session/"], ["GET", "/"], ["OPTIONS", "/ghost/api/admin/posts/"],
  ]) assert.equal(guardSetup(request(method, path)), undefined);
});
