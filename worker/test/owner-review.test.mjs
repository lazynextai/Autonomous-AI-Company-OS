import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { starter } from "../scripts/pilot-runtime.mjs";
import { walkthrough } from "../scripts/owner-demo.mjs";
import { recoveryDrill } from "../scripts/company-recovery.mjs";

async function make(t, options = {}, extra = {}) {
  const instance = await starter(options, extra);
  t.after(instance.close);
  return instance;
}
async function call(s, path, data, status = 200, options = {}) {
  const r = await s.request("owner", path, data, options);
  assert.equal(r.status, status);
  assert.equal(r.headers.get("Cache-Control"), "private, no-store");
  const body = await r.text();
  assert.ok(!body.includes(s.bindings.COMPANY_OWNER_TOKEN));
  return JSON.parse(body);
}
async function confirmation(s) {
  const info = await call(s, "setup");
  assert.equal(info.confirmed_at, null);
  return { instance: info.configuration.instance, configuration_hash: info.configuration_hash };
}

test("a new review is empty, explicit and bound to the owner's own company", async (t) => {
  const a = await make(t);
  const b = await make(t, { COMPANY_INSTANCE: "another", COMPANY_NAME: "Another Studio" });
  const fa = await confirmation(a);
  const fb = await confirmation(b);
  assert.notEqual(fa.configuration_hash, fb.configuration_hash);
  await call(b, "setup", undefined, 401, {
    headers: { authorization: "Bearer " + a.bindings.COMPANY_OWNER_TOKEN },
  });
  await call(b, "setup/confirm", fa, 409);
  const profile = { name: "lean-startup", version: 2 };
  await call(a, "setup/profile", { ...fa, ...profile }, 409);
  await call(a, "setup/confirm", { ...fa, dispatch: true }, 400);
  const approved = await call(a, "setup/confirm", fa);
  assert.ok(approved.confirmed_at);
  assert.equal((await call(a, "setup/confirm", fa)).confirmed_at, approved.confirmed_at);
  await call(a, "setup/profile", { ...fa, ...profile, enable: true }, 409);
  await call(a, "setup/profile", { ...fa, ...profile, version: "2" }, 400);
  await call(a, "setup/profile", { ...fa, ...profile, version: 0 }, 400);
  const selected = await call(a, "setup/profile", { ...fa, ...profile });
  assert.equal(selected.profile.source, "d1");
  assert.equal(selected.configuration.instance, fa.instance);
  assert.equal(selected.effective.billing, false);
  assert.equal(selected.effective.client_data, false);
  assert.equal(selected.effective.delivery_access, false);
  assert.equal(selected.effective.scheduled_work, false);
  assert.deepEqual(selected.effective.connectors, []);
  assert.deepEqual(await confirmation(b), fb);
  const before = await call(b, "setup/confirm", fb);
  assert.equal(before.profile, null);
  for (const path of [
    "query",
    "setup?dispatch=1",
    "manifests/activate",
    "kv/get",
    "delivery/board",
    "api/v1/billing/checkout",
    "api/v1/social",
    "api/v1/connectors",
    "mcp",
    "api/v1/leads",
  ]) {
    await call(a, path, {}, 404);
    await call(a, path, undefined, 404);
  }
  await call(a, "setup/profile", {}, 415, {
    headers: { authorization: "Bearer " + a.bindings.COMPANY_OWNER_TOKEN, "content-type": "text/plain" },
  });
  await call(a, "setup/confirm", { big: "x".repeat(16385) }, 413);
  await a.db.prepare("UPDATE review_installation SET configuration_hash='stale'").run();
  await call(a, "setup", undefined, 409);
  await call(a, "setup/confirm", fa, 409);
  assert.equal((await call(b, "setup")).profile, null);
});

test("reject a reused database and incompatible settings without activating a company", async (t) => {
  const a = await make(
    t,
    {},
    {
      seed: async (db) => {
        await db.prepare("CREATE TABLE company_brain (id INTEGER PRIMARY KEY)").run();
      },
    },
  );
  await call(a, "setup/confirm", await confirmation(a), 409);
  assert.equal((await a.db.prepare("SELECT COUNT(*) AS n FROM review_installation").first()).n, 0);
  const untrusted = [
    { COMPANY_PLAN: "purchased" },
    { COMPANY_MONTHLY_CAP_CENTS: "-1" },
    { COMPANY_PRODUCT_ORIGIN: "https://product.demo.invalid/path" },
    { COMPANY_OWNER_TOKEN: "short" },
    { COMPANY_SENDER: "<s>" },
  ];
  for (const settings of untrusted) {
    const other = await starter(settings);
    try {
      await call(other, "setup", undefined, 503);
    } finally {
      await other.close();
    }
  }
});

test("selection, rollback, update, interrupted upgrade and isolated restore", async () => {
  const sample = await walkthrough();
  assert.equal(sample.profiles[0], sample.profiles[2]);
  assert.notEqual(sample.profiles[0], sample.profiles[1]);
  const drill = await recoveryDrill();
  assert.equal(drill.rolled_back, true);
  assert.equal(drill.applied, drill.upgraded_from + drill.resumed);
  assert.ok(drill.resumed >= 2 && drill.changed_migration_refused);
});

test("the review entry point has no scheduler and no outbound bindings", async () => {
  const cfg = await readFile(new URL("../wrangler.company.toml.example", import.meta.url), "utf8");
  assert.match(cfg, /main = "src\/company-worker\.ts"/);
  assert.match(cfg, /workers_dev = false/);
  assert.doesNotMatch(
    cfg,
    /^(?:routes|crons|account_id|COMPANY_OWNER_TOKEN)\s*=|\[\[?(services|queues|triggers|ai|browser|r2_buckets)/m,
  );
  const source = await readFile(new URL("../src/company-worker.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /from "\.\/(index|services|billing|public_api)"|async (queue|scheduled)\(/);
});
