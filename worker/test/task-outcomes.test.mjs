import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";

const file = name => fileURLToPath(new URL(name, import.meta.url));
const compiled = await build({ entryPoints: [file("../src/task-outcomes.ts")], bundle: true,
  platform: "neutral", format: "esm", write: false });
const { requiredOutcome, deferExternalOutcome, hasUnfilledSlot } = await import("data:text/javascript;base64," +
  Buffer.from(compiled.outputFiles[0].contents).toString("base64"));

test("cloud and local writers use the same outcome routing", () => {
  const rows = JSON.parse(readFileSync(file("../../tests/fixtures/task_outcomes.json"), "utf8"));
  for (const r of rows) assert.equal(requiredOutcome(r.task)?.kind ?? null, r.route, r.example);
  assert.equal(requiredOutcome("Please publish a release")?.kind, "publication");
  assert.equal(requiredOutcome("Refund the buyer")?.kind, "owner_decision");
  assert.equal(requiredOutcome("Draft a release note"), null);
  assert.equal(hasUnfilledSlot("[Insert CTA button]"), true);
  assert.equal(hasUnfilledSlot("A complete sentence."), false);
});

test("external requests require review without executing a new attempt or overwriting a result", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync(file("../../db/migrations/001_initial.sql"), "utf8"));
  const mock = { prepare(sql) {
    return { bind(...params) { return { run: async () => ({ meta: db.prepare(sql).run(...params) }) }; } };
  } };
  const row = { id: "id1", description: "Deliver the report to the customer" };
  db.prepare("INSERT INTO task_log (id,task_id,agent_id,description) VALUES (?, 'i', 'devops', ?)").run(row.id,row.description);
  return (async () => {
    assert.equal(await deferExternalOutcome(mock, { ...row, description: "Draft a proposal" }), null);
    assert.equal((await deferExternalOutcome(mock, row)).state, "awaiting_review");
    const first = db.prepare("SELECT status, attempts, result FROM task_log").get();
    assert.equal(first.status,"escalated");
    assert.match(first.result,/review_required:external_communication/);
    assert.equal(first.attempts,0);
    assert.equal((await deferExternalOutcome(mock,row)).state,"changed");
    db.exec("UPDATE task_log SET status='completed'");
    assert.equal((await deferExternalOutcome(mock,row)).state,"changed");
    assert.equal(db.prepare("SELECT status FROM task_log").get().status, "completed");
  })();
});
