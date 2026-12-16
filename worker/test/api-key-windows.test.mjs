import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { loadModule } from "./helpers/lift.mjs";

function gateway(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const migration = name => db.exec(readFileSync(new URL("../../db/migrations/" + name, import.meta.url), "utf8"));
  migration("003_api_keys.sql");
  migration("017_api_key_windows.sql");
  let now = 90_000;
  const { authorize, sha256 } = loadModule("gateway.ts", {
    Date: class extends Date { static now() { return now; } },
  }, ["authorize", "sha256"]);
  const env = {
    DB: {
      prepare(sql) {
        const stmt = db.prepare(sql);
        return { bind: (...args) => ({ first: async () => stmt.get(...args) ?? null }) };
      },
    },
    // The counter must not depend on a KV write for each dashboard read.
    get EPHEMERAL() { throw Error("KV should not be used for the API budget"); },
  };
  async function issue(limit, scopes = "read") {
    const value = "lzk_" + crypto.randomUUID();
    db.prepare("INSERT INTO api_keys(key_hash,key_prefix,name,rate_limit_rpm,scopes) VALUES(?,?,?,?,?)")
      .run(await sha256(value), value.slice(0, 12), "test", limit, scopes);
    return value;
  }
  async function call(key, scope = "read", path = "/api/v1/status") {
    const headers = path === "/mcp" ? { authorization: "Bearer " + key } : { "x-api-key": key };
    const req = new Request("https://example.invalid" + path, { headers });
    const { res } = await authorize(req, env, scope);
    return res || new Response(null, { status: 200 });
  }
  return { db, call, issue, migrate: () => migration("017_api_key_windows.sql"), at: value => { now = value; } };
}

test("parallel REST, MCP and A2A checks share one allowance, with no cross-key interference", async t => {
  const { db, call, issue } = gateway(t);
  const key = await issue(12, "read,write");
  const other = await issue(1, "admin");
  const paths = ["/api/v1/agents", "/mcp", "/a2a"];
  const batch = await Promise.all(Array.from({ length: 60 }, (_, i) =>
    call(key, i % 3 === 2 ? "write" : "read", paths[i % 3])));
  assert.equal(batch.filter(r => r.ok).length, 12);
  assert.equal(batch.filter(r => r.status === 429).length, 48);
  const full = batch.find(r => r.status === 429);
  assert.deepEqual(await full.json(), { error: "rate limit exceeded", limit: 12 });
  assert.equal(full.headers.get("retry-after"), "30");
  assert.equal(full.headers.get("cache-control"), "no-store");
  assert.equal((await call(other, "write")).status, 200);
  assert.deepEqual(db.prepare("SELECT requests FROM api_key_windows ORDER BY api_key_id").all().map(r => r.requests), [12, 1]);
});

test("a new minute reuses the row and a late older request cannot reset it", async t => {
  const { db, call, issue, migrate, at } = gateway(t);
  const key = await issue(1);
  at(119_999);
  assert.equal((await call(key)).status, 200);
  assert.equal((await call(key)).headers.get("retry-after"), "1");
  at(120_000);
  assert.equal((await call(key)).status, 200);
  migrate();
  assert.equal((await call(key)).headers.get("retry-after"), "60");
  at(119_999);
  assert.equal((await call(key)).status, 429);
  assert.deepEqual(db.prepare("SELECT minute, requests FROM api_key_windows").all().map(r => [r.minute, r.requests]), [[2, 1]]);
  db.exec("DELETE FROM api_keys");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM api_key_windows").get().n, 0);
});

test("a denied scope, invalid credential and revoked key cannot consume a request", async t => {
  const { db, call, issue } = gateway(t);
  const key = await issue(1);
  assert.equal((await call(key, "write")).status, 403);
  assert.equal((await call("lzk_unknown")).status, 401);
  db.exec("UPDATE api_keys SET revoked_at = 'now'");
  assert.equal((await call(key)).status, 401);
  assert.equal(db.prepare("SELECT count(*) n FROM api_key_windows").get().n, 0);
});

test("unavailable key or quota storage fails closed without returning a database error", async t => {
  const { db, call, issue } = gateway(t);
  const key = await issue(5);
  for (const table of ["api_key_windows", "api_keys"]) {
    db.exec("DROP TABLE " + table);
    const r = await call(key);
    assert.equal(r.status, 503);
    assert.equal(r.headers.get("retry-after"), "5");
    assert.deepEqual(await r.json(), { error: "API authorization temporarily unavailable" });
  }
});
