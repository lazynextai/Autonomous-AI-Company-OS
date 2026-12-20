import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readAgencySummary, maxSummaryBytes } from "../lib/agency-summary.ts";
import { activitySql, summarizeTasks } from "../lib/task-summary.ts";
import { classifySql } from "../lib/blast_radius.ts";

const data = {
  format: "lazynext-agency-summary/1", purpose: "field", asOf: "2026-12-20",
  qualified: 20, costly: 8, permissions: 5, budgets: 3, collected: 3, accepted: 3,
  renewed: 2, returnedUnaided: 1, cases: 30, agencies: 3, planned: 3, checked: 3, held: 3,
  criticalMisses: 0, leastSaved: .30, margin: .76, topShare: .6, afterExit: 80,
  lowerPriceMargin: .70, comparison: "review",
};
const read = changes => readAgencySummary(JSON.stringify({ ...data, ...changes }));

test("exact owner export only, with unknowns and practice preserved", () => {
  assert.deepEqual(read({}), data);
  assert.equal(read({ purpose: "training", comparison:"open" }).purpose, "training");
  assert.equal(read({ topShare:null, lowerPriceMargin:null, afterExit:null }).afterExit, null);
  assert.equal(read({ comparison: "stop", criticalMisses: 2 }).criticalMisses, 2);
  assert.equal(readAgencySummary(" ".repeat(maxSummaryBytes) + JSON.stringify(data)), null);
  assert.equal(readAgencySummary("1"), null);
  assert.equal(readAgencySummary('{"format":"bad"}'), null);
  assert.equal(readAgencySummary(JSON.stringify(data).replace("0.76","1e999")), null);
});

test("unexpected fields, impossible results and practice wins cannot open as field results", () => {
  for (const change of [
    {tickets: []},{client:"do not display"},{asOf:"2026-02-29"},{purpose:"training"},{margin:"75%"},
    {collected:6},{collected:1},{renewed:4},{accepted:1},{cases:20},{criticalMisses:1},
    {leastSaved:.27},{held:2},{planned:2},{checked:2},{topShare:null},{qualified:-1},
    {returnedUnaided:1.5},{permissions:true},{lowerPriceMargin:1.2},{comparison:"approved"},
    {margin:undefined},{asOf:"2026-02-0x"},{comparison:"open",cases:0,agencies:0},
  ]) assert.equal(read(change), null, JSON.stringify(change));
});

test("one bounded read includes escalated work and the latest scores in chronological order", t => {
  assert.equal(classifySql(activitySql), "read");
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("CREATE TABLE task_log (task_id TEXT, created_at TEXT, performance_score REAL, status TEXT)");
  const insert = db.prepare("INSERT INTO task_log VALUES(?,?,?,?)");
  for (let i=1; i<=40;i++) insert.run("x"+i,new Date(Date.UTC(2026,9,i)).toISOString(),i,i%2?"failed":"escalated");
  insert.run("z", "2026-11-09", null, "future-type");
  const result = summarizeTasks(db.prepare(activitySql).all());
  assert.equal(result.days.length,14);
  assert.equal(result.days.at(-1).count,2);
  assert.equal(result.scores.length,30);
  assert.equal(result.scores[0].score,11);
  assert.equal(result.scores.at(-1).score,40);
  assert.deepEqual(result.statuses.map(v=>[v.name,v.value]), [["failed",20],["escalated",20],["other",1]]);
});
