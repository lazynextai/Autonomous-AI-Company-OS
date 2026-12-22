import test from "node:test";
import assert from "node:assert/strict";
import { example, exampleTime as now } from "../../verification/outcomes/examples.mjs";
import {
  inspect,
  snapshot,
  compareProgress,
  allowed,
  checkBaseline,
} from "../../verification/outcomes/pack.mjs";
import { groupAdvice, detailsFor, handoverText, spendNote } from "../../verification/outcomes/summary.mjs";

function pair(limit = 800) {
  const one = example("agent", "clean");
  const two = example("agent", "clean");
  const three = example("order", "clean");
  two.readings[0].id = two.plan.id = "JOB-804";
  two.plan.subject = "ITEM-774";
  for (const [i, e] of two.readings[0].events.entries()) {
    e.subject = two.plan.subject;
    e.record = "PROOF-" + i;
  }
  return {
    plan: {
      format: "ln-outcomes/2",
      scope: "example",
      agentBudget: limit,
      plans: [one.plan, two.plan, three.plan],
    },
    log: {
      format: "ln-observations/1",
      scope: "example",
      readings: [...one.readings, ...two.readings, ...three.readings],
    },
  };
}
test("a shared cap covers the last verified costs once per task, even across refreshes", () => {
  const { plan, log } = pair();
  const fresh = structuredClone(log.readings[0]);
  fresh.at++;
  log.readings.push(fresh);
  const held = inspect(plan, log, now);
  assert.deepEqual(held.tally, { stop: 2, unknown: 0, review: 1, reopened: 0 });
  assert.equal(held.rows[0].code, "budget");
  assert.match(spendNote(plan, log, held), /\$10\.00.*\$8\.00.*\$2\.00 above/);
  assert.equal(groupAdvice(held)[0], "Hold the group");
  assert.equal(held.rows.at(-1).kind, "order");
  const note = handoverText(held);
  assert.match(note, /Practice handover/);
  assert.equal(note.match(/Plan \d+ · /g).length, 3);
  assert.doesNotMatch(note, /\$|ITEM-|JOB-|READ-|500|PROOF-|AUDIT-|BUDGET-/);
  assert.match(detailsFor(plan, log, held.rows[0]).join(" "), /Expected.*\$5\.00\nObserved.*\$5\.00/);
  for (const n of [0, 1, 799, 999, 1000, 1001, 200000000000]) {
    plan.agentBudget = n;
    allowed(plan, now);
    assert.equal(inspect(plan, log, now).tally.review, n < 1000 ? 1 : 3);
  }
  plan.agentBudget = 0;
  for (const r of log.readings.filter((r) => r.kind === "agent")) r.events.at(-1).value = 0;
  assert.equal(inspect(plan, log, now).tally.review, 3);
});
test("an unread cost keeps the group open and a second plan cannot hide an overlapping action", () => {
  const { plan, log } = pair(1000);
  const partial = { ...log, readings: log.readings.slice(1) };
  const held = inspect(plan, partial, now);
  assert.equal(held.tally.unknown, 2);
  assert.equal(held.rows[1].code, "unsettled");
  assert.match(spendNote(plan, partial, held), /Total cost unknown/);
  assert.equal(groupAdvice(held)[0], "Leave the group open");
  const old = { plans: plan.plans, format: "ln-outcomes/1", scope: "example" };
  assert.match(spendNote(old, log, inspect(old, log, now)), /no shared budget/);
  plan.plans[1].subject = plan.plans[0].subject;
  for (const e of log.readings[1].events) e.subject = plan.plans[0].subject;
  assert.deepEqual(
    inspect(old, log, now).rows.map((r) => r.code),
    ["overlap", "overlap", "match"],
  );
  assert.deepEqual(
    inspect(plan, log, now).rows.map((r) => r.code),
    ["overlap", "overlap", "match"],
  );
});
test("the agreed limit must be a whole nonnegative amount and cannot be added to an old plan", async () => {
  const { plan, log } = pair();
  for (const agentBudget of [-1, 1.01, false, Infinity, undefined, "800", 200000000001]) {
    assert.throws(() => inspect({ ...plan, agentBudget }, log, now));
    assert.throws(() => allowed({ ...plan, agentBudget }, now));
  }
  for (const invalid of [
    { ...plan, format: "ln-outcomes/1" },
    { ...plan, fee: 1 },
    { ...plan, plans: plan.plans.slice(2) },
  ]) {
    assert.throws(() => inspect(invalid, log, now));
    assert.throws(() => allowed(invalid, now));
  }
  const saved = await snapshot(plan, log, now);
  assert.equal((await compareProgress({ ...plan, agentBudget: 799 }, log, saved, now)).state, "different");
});
test("rechecking a receipt can distinguish later evidence, expiry and edits to earlier history", async () => {
  const { plan, log } = pair(1000);
  const first = await snapshot(plan, log, now);
  const later = structuredClone(log.readings[0]);
  later.at = now + 2;
  later.events.push({ ...later.events.at(-1), record: "LATE-55" });
  log.readings.push(later);
  const d = await compareProgress(plan, log, first, now + 3);
  assert.deepEqual(d, { state: "extended", added: 1, lost: [1, 2], gained: [] });
  log.readings[0].events.at(-1).value = 1;
  assert.equal((await compareProgress(plan, log, first, now + 4)).state, "different");
  const m = pair(1100);
  const previous = await snapshot(m.plan, m.log, now);
  assert.equal((await compareProgress(m.plan, m.log, previous, now + 3601)).state, "changed");
  const none = await snapshot(m.plan, { ...m.log, readings: [] }, now);
  assert.deepEqual((await compareProgress(m.plan, m.log, none, now + 1)).gained, [1, 2, 3]);
});
test("a handover and its detail panel never display unvalidated leftovers after a fault", () => {
  const { plan, log } = pair();
  log.readings[0].events[0].subject = "OTHER-1";
  log.readings[0].events[1].by = "arbitrary imported text";
  const report = inspect(plan, log, now);
  const row = report.rows.find((r) => r.position === 1);
  assert.equal(row.code, "subject");
  assert.doesNotMatch(detailsFor(plan, log, row).join(" ") + handoverText(report), /arbitrary imported/);
});

test("a separate original catches a missing task, changed scope and an increased budget", async () => {
  const { plan, log } = pair(1000);
  const saved = await snapshot(plan, log, now);
  assert.equal(await checkBaseline(plan, log, saved, now + 1), "history");
  assert.equal(
    await checkBaseline(
      plan,
      log,
      { plans: plan.plans, format: plan.format, agentBudget: 1000, scope: "example" },
      now,
    ),
    "plan",
  );
  for (const change of [
    (p) => p.agentBudget++,
    (p) => p.plans[0].steps.at(-1).value++,
    (p) => p.plans[2].until++,
    (p) => p.plans.reverse(),
    (p) => p.plans.pop(),
    (p) => (p.extra = true),
  ]) {
    const modified = structuredClone(plan);
    change(modified);
    await assert.rejects(checkBaseline(modified, log, plan, now));
  }
  const missing = structuredClone(plan);
  missing.plans.pop();
  log.readings.pop();
  assert.equal(inspect(missing, log, now).tally.review, 2);
  for (const original of [saved, plan, {}, null])
    await assert.rejects(checkBaseline(missing, log, original, now));
  assert.equal(await checkBaseline(plan, log, plan, now), "plan");
  assert.equal(inspect(plan, log, now).tally.unknown, 1);
});
