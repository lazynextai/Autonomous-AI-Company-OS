import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadModule, fakeKv } from "./helpers/lift.mjs";

const packs = ["lean-startup", "agency-accessibility"].map(name =>
  JSON.parse(readFileSync(new URL("../../templates/" + name + ".json", import.meta.url))));
const services = readFileSync(new URL("../src/services.ts", import.meta.url), "utf8");
const ids = [...services.match(/const CONNECTOR_IDS = \[([\s\S]*?)\];/)[1].matchAll(/"([a-z]+)"/g)].map(m => m[1]);

// Run the actual SQL, including the regression where a second pack had the
// higher insertion id after switching back to the first pack.
test("selecting a pack and rolling back is atomic across names and versions", async t => {
  if (Number(process.versions.node.split(".")[0]) < 22) return t.skip("Node with built-in SQLite required");
  const { DatabaseSync } = await import("node:sqlite");
  for (const [a, b] of [packs, [...packs].reverse(), [packs[0], { ...packs[0], version: packs[0].version + 1, icp: packs[1].icp }]]) {
    const db = new DatabaseSync(":memory:");
    t.after(() => db.close());
    db.exec("CREATE TABLE episodic_events(scope TEXT, payload TEXT)");
    const { activateManifest, latestManifest, validateAndStoreManifest } = loadModule(
      "manifests.ts", { json: (data, status = 200) => Response.json(data, { status }),
        CONNECTOR_IDS: ids, AUTHORITY_CLASSES: ["auto", "approval", "human_only"] },
      ["activateManifest", "latestManifest", "validateAndStoreManifest"]);
    const env = { DB: { prepare(sql) {
      const statement = db.prepare(sql);
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        async first() { return statement.get(...args) ?? null; },
        async run() { return { meta: statement.run(...args) }; },
      };
    } }, EPHEMERAL: fakeKv() };
    for (const pack of [a, b]) assert.equal((await validateAndStoreManifest(env, pack)).status, 200);
    assert.equal((await validateAndStoreManifest(env, { ...a, goals: ["different"] })).status, 409);
    db.exec("UPDATE company_manifests SET activated = 1");
    assert.equal((await latestManifest(env)).status, 409);
    for (const pack of [a, b, a]) {
      const result = await (await activateManifest(env, pack)).json();
      const { active } = await (await latestManifest(env)).json();
      assert.equal(result.ok, true);
      assert.equal(active.active_count, 1);
      assert.equal(active.name, pack.name);
      assert.equal(active.version, pack.version);
      assert.deepEqual(JSON.parse(active.body).icp, pack.icp);
    }
    db.exec("CREATE TRIGGER reject_change BEFORE UPDATE ON company_manifests WHEN NEW.activated=1 BEGIN SELECT RAISE(ABORT,'interrupted'); END");
    await assert.rejects(activateManifest(env, b), /interrupted/);
    assert.equal((await (await latestManifest(env)).json()).active.active_count, 1);
    assert.equal(JSON.parse((await (await latestManifest(env)).json()).active.body).name, a.name);
  }
});
