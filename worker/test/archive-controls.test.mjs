import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

class LocalContainer {
  stops = 0;
  replacements = 0;
  constructor(_, env) { this.env = env; }
  async stop() { this.stops++; }
  async destroy() { this.replacements++; }
  async fetch() { throw new Error("An admin request must never reach the application"); }
}

function service(app, name) {
  const source = readFileSync(new URL(`../../ops/${app}/src/index.ts`, import.meta.url), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("exports", "require", js)(exports, (id) => {
    assert.equal(id, "@cloudflare/containers");
    return { Container: LocalContainer };
  });
  return exports[name];
}

const fixture = {
  ADMIN_RESTART_KEY: "test", R2_BUCKET: "test",
  R2_ACCESS_KEY_ID: "mock", R2_SECRET_ACCESS_KEY: "mock", R2_ACCOUNT_ID: "mock",
  R2_ARCHIVE_PASSWORD: "x".repeat(80), RECOVERY_ANCHOR_SHA256: "a".repeat(64),
};

for (const [app, name] of [["postiz", "PostizStack2"], ["listmonk", "ListmonkStack"],
  ["mattermost", "MattermostStack"]]) {
  test(`${app} only allows intentional restarts and forwards the archive settings`, async () => {
    const Stack = service(app, name);
    const instance = new Stack({}, fixture);
    const request = (method, key = "test", hard = true) => new Request(
      "https://service.example.test/__admin/restart-container" + (hard ? "?hard=1" : ""),
      { method, headers: { "x-admin-key": key } },
    );
    assert.equal(instance.envVars.REQUIRE_PRIVATE_ARCHIVE, "1");
    assert.equal(instance.envVars.R2_ARCHIVE_PASSWORD, fixture.R2_ARCHIVE_PASSWORD);
    assert.equal(instance.envVars.RECOVERY_ANCHOR_SHA256, fixture.RECOVERY_ANCHOR_SHA256);
    for (const method of ["GET", "HEAD", "DELETE"]) {
      assert.equal((await instance.fetch(request(method))).status, 405);
    }
    assert.equal((await instance.fetch(request("POST", "wrong"))).status, 403);
    assert.equal(instance.stops + instance.replacements, 0);
    for (const setting of Object.keys(fixture).filter(key => key !== "ADMIN_RESTART_KEY")) {
      const partial = new Stack({}, { ...fixture, [setting]: "" });
      assert.equal((await partial.fetch(request("POST"))).status, 409);
      assert.equal(partial.stops + partial.replacements, 0);
    }
    for (const invalid of [
      { R2_BUCKET: "not/a/bucket" }, { R2_ARCHIVE_PASSWORD: "short" },
      { RECOVERY_ANCHOR_SHA256: "incorrect" },
      ...(app === "postiz" ? [{ CLOUDFLARE_BUCKETNAME: fixture.R2_BUCKET }] : []),
    ]) {
      const unsafe = new Stack({}, { ...fixture, ...invalid });
      assert.equal((await unsafe.fetch(request("POST"))).status, 409);
      assert.equal(unsafe.replacements, 0);
    }
    assert.equal((await instance.fetch(request("POST", "test", false))).status, 200);
    assert.equal(instance.stops, 1);
    assert.equal(instance.replacements, 0);
    assert.equal((await instance.fetch(request("POST"))).status, 200);
    assert.equal(instance.replacements, 1);
  });
}
