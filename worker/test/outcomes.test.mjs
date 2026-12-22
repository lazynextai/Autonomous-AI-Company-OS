import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  statSync,
  mkdirSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { example, exampleTime as now, scenarios } from "../../verification/outcomes/examples.mjs";
import { checkOutcome, validPlan, workflows } from "../../verification/outcomes/check.mjs";
import {
  inspect,
  makeExamples,
  allowed,
  requireExtension,
  nextDeadline,
  snapshot,
  compareSummary,
} from "../../verification/outcomes/pack.mjs";
import { parseFile, sizeLimit } from "../../verification/outcomes/input.mjs";
import {
  estimate,
  measure,
  practiceBook,
  services,
  lastClosedMonth,
} from "../../verification/outcomes/monthly.mjs";
import { audit, expected } from "../../verification/outcomes/audit.mjs";
import { source } from "../../verification/outcomes/readings.mjs";

test("all business profiles have separate problem, fix, contradiction, expiry and incomplete readings", () => {
  assert.deepEqual(Object.keys(workflows).sort(), Object.keys(expected).sort());
  assert.deepEqual(Object.keys(scenarios).sort(), Object.keys(expected).sort());
  for (const [kind, finding] of Object.entries(expected)) {
    for (const [mode, code] of Object.entries({
      problem: finding,
      clean: "match",
      later: "repeated",
      changed: "changed",
      partial: "incomplete",
      stale: "stale",
    })) {
      const { plan, readings } = example(kind, mode);
      const before = structuredClone({ plan, readings });
      const answer = checkOutcome(plan, readings, now);
      assert.equal(answer.code, code, kind + " " + mode);
      assert.equal(answer.reopened, ["changed", "later"].includes(mode));
      assert.equal(answer.status === "review", mode === "clean");
      assert.deepEqual({ plan, readings }, before);
    }
    const repair = example(kind, "clean");
    assert.equal(checkOutcome(example(kind).plan, repair.readings, now).code, "source");
    const until = repair.readings[0].at + repair.plan.maxAge;
    assert.equal(checkOutcome(repair.plan, repair.readings, until - 1).expires, until);
    assert.equal(checkOutcome(repair.plan, repair.readings, until).code, "stale");
  }
});
test("bounded subset, history and ordering checks do not release on a disagreement", () => {
  assert.deepEqual(audit(), {
    invented: true,
    kinds: 12,
    valid: 86,
    held: 1804,
    reopened: 380,
    total: 1890,
  });
});
test("the owner and the observer must supply coherent, separate references", () => {
  for (const kind of Object.keys(workflows)) {
    const { plan, readings } = example(kind, "clean");
    const read = readings[0];
    for (const invalid of [
      null,
      {},
      Object.create(plan),
      { ...plan, observer: plan.steps[0].by },
      { ...plan, steps: [] },
      { ...plan, until: plan.from + 31 * 86400 + 1 },
      { ...plan, maxAge: 86401 },
      { ...plan, kind: "constructor" },
      { ...plan, note: "private" },
      { ...plan, scope: "live" },
      { ...plan, id: "not an anonymous reference" },
    ])
      assert.equal(checkOutcome(invalid, readings, now).code, "plan");
    assert.equal(checkOutcome(plan, [], now).code, "missing");
    assert.equal(checkOutcome(plan, readings, plan.from - 1).code, "closed");
    assert.equal(checkOutcome(plan, readings, plan.until).code, "closed");
    assert.equal(checkOutcome(plan, [{ ...read, at: now + 1 }], now).code, "time");
    assert.equal(checkOutcome(plan, [read, read], now).code, "time");
    assert.equal(checkOutcome(plan, [{ ...read, extra: null }], now).code, "input");
    for (const key of ["build", "observer", "kind", "scope", "id"]) {
      assert.equal(checkOutcome(plan, [{ ...read, [key]: "BAD-123" }], now).code, "source");
    }
  }
  for (const [kind, key] of [
    ["agent", "to"],
    ["code", "to"],
    ["signup", "to"],
    ["handover", "to"],
    ["enterprise", "to"],
    ["payment", "value"],
    ["refund", "value"],
    ["order", "value"],
    ["email", "value"],
    ["agent", "by"],
  ]) {
    const { plan } = example(kind, "clean");
    plan.steps[1][key] = key === "by" ? plan.steps[0].by : key === "value" ? 79 : "X-1";
    assert.equal(validPlan(plan), false);
  }
  const p = example("agent", "clean");
  p.readings[0].events[3].value = 0;
  assert.equal(checkOutcome(p.plan, p.readings, now).status, "review");
  p.readings[0].events[3].value = 501;
  assert.equal(checkOutcome(p.plan, p.readings, now).code, "limit");
});

test("the exchange rejects ambiguous or unsafe values, even if the last value is valid", () => {
  for (const text of [
    '{"a":0,"a":1}',
    '{"a":{"b":4,"b":2}}',
    '{"a":0,"\\u0061":1}',
    '{"__proto__":0}',
    '{"a":1.2}',
    '{"a":2e3}',
    '{"a":-0}',
    '{"a":9007199254740993}',
    "[0]xxxxx",
    "[\n",
    "{}".repeat(sizeLimit),
    "[".repeat(12) + "]".repeat(12),
  ])
    assert.throws(() => parseFile(text));
  const safe = { a: [{ b: 'escaped " braces { 500 : }' }, { b: true }] };
  assert.deepEqual(parseFile(JSON.stringify(safe)), safe);
  const { plan, log } = makeExamples("clean", now);
  assert.deepEqual(parseFile(JSON.stringify(plan)), plan);
  for (const forbidden of [
    { ...log, extra: "hidden" },
    { ...log, readings: [null] },
    { ...log, readings: Array(5001).fill(log.readings[0]) },
    { ...log, scope: "private-test" },
    { ...log, readings: [{ ...log.readings[0], id: "BAD-3" }] },
  ])
    assert.throws(() => inspect(plan, forbidden, now));
  const duplicate = structuredClone(log);
  duplicate.readings[0].events[0].record = duplicate.readings[1].events[0].record;
  assert.throws(() => inspect(plan, duplicate, now));
  assert.throws(() => inspect({ ...plan, plans: plan.plans.concat(plan.plans[0]) }, log, now));
  assert.throws(() => inspect(plan, log, Infinity));
  assert.throws(() => requireExtension(log.readings, { ...log, readings: [] }));
  assert.throws(() => requireExtension(log.readings, duplicate));
  requireExtension(log.readings, { ...log, readings: log.readings.concat(log.readings[0]) });
  plan.plans[0].until = now;
  const out = inspect(plan, log, now);
  assert.deepEqual(out.tally, { stop: 0, unknown: 1, review: 11, reopened: 0 });
  assert.equal(nextDeadline(plan, out, now), now + 3480);
  assert.throws(() => allowed(plan, now));
  assert.doesNotMatch(JSON.stringify(out), /OWNER-|AUDIT-|JOB-|BUILD-|READ-|ADDRESS-/);
});

test("planner allows only feasible workload and separates estimates from receipts", () => {
  const p = {
    service: "release",
    accounts: 10,
    units: 2,
    minutes: 85,
    rate: 3600,
    perRun: 400,
    fee: 45000,
    fixed: 50000,
    hours: 80,
    target: 75,
    buyerHours: 6,
    buyerRate: 8000,
  };
  assert.equal(Object.keys(services).length, 7);
  for (const service of Object.keys(services)) {
    const r = estimate({ ...p, service });
    assert.equal(r.net, 290000);
    assert.equal(r.delivery, 11000);
    assert.equal(r.minimum, 44000);
    assert.equal(r.breakEven, 2);
    assert.equal(r.benefit, 48000);
    assert.equal(r.capacity, 28);
  }
  const short = estimate({ ...p, hours: 1 });
  assert.equal(short.scheduled, 0);
  assert.equal(short.cash, 0);
  assert.equal(short.net, -50000);
  assert.equal(estimate({ ...p, fee: 1000 }).breakEven, null);
  for (const change of [
    { units: 0 },
    { service: "toString" },
    { minutes: Infinity },
    { accounts: 1.5 },
    { target: 100 },
    { usd: 1 },
  ])
    assert.throws(() => estimate({ ...p, ...change }));
});
test("a saved summary ties the report to both original sources and its time", async () => {
  const { plan, log } = makeExamples("clean", now);
  const saved = await snapshot(plan, log, now);
  assert.equal(await compareSummary(plan, log, saved, now + 5), "matches");
  assert.equal(await compareSummary(plan, log, saved, now + 3700), "changed");
  assert.equal(await compareSummary(plan, log, saved, now - 1), "invalid");
  assert.equal(await compareSummary(plan, log, { ...saved, extra: true }, now), "different");
  assert.equal(await compareSummary(plan, log, { ...saved, tally: {} }, now), "different");
  log.readings[0].events[0].record = "NEW-8";
  assert.equal(await compareSummary(plan, log, saved, now), "different");
});
test("paired quality figures, refunds, losses and retention cannot turn a practice ledger into a sale", () => {
  const original = practiceBook();
  const r = measure(original);
  assert.equal(lastClosedMonth(new Date("2025-01-01T00:00Z")), "2024-12");
  assert.equal(r.scope, "practice");
  assert.equal(r.retention, 0.5);
  assert.equal(r.active, 1);
  assert.equal(r.repeated, 1);
  assert.equal(r.lost, 1);
  assert.equal(r.minutesSaved, 120);
  assert.equal(r.repairMinutesSaved, 40);
  assert.equal(r.problems, 4);
  assert.equal(r.intercepted, 2);
  assert.equal(r.newMistakes, 1);
  assert.match(r.advice, /Stop/);
  assert.equal(r.receipts, 45000);
  assert.equal(r.afterOverhead, 11500);
  assert.deepEqual(
    r.byAccount.map((a) => a.afterDelivery),
    [32000, -13000],
  );
  assert.doesNotMatch(JSON.stringify(r), /A-[0-9]/);
  assert.throws(() => measure(original, original.period + "-03"));
  assert.throws(() => measure({ ...original, complete: false }));
  const current = original.current;
  assert.throws(() => measure({ ...original, current: [...current, current[0]] }));
  for (const invalid of [
    { account: "A-01" },
    { account: "abc" },
    { wrong: 1, problems: 1 },
    { intercepted: 2 },
    { wrong: 0, intercepted: 0 },
    { refund: 60000 },
    { paid: 0.01 },
    { oldRepair: 311 },
    { cases: 0 },
    { name: "private" },
  ])
    assert.throws(() => measure({ ...original, current: [{ ...current[0], ...invalid }] }));
  const blank = measure({ ...original, previous: [], current: [] });
  assert.equal(blank.retention, null);
  assert.equal(blank.minutesSaved, null);
});

const path = fileURLToPath(new URL("../../verification/outcomes/cli.mjs", import.meta.url));
function scratch(t) {
  const folder = mkdtempSync(join(tmpdir(), "ln-outcome-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}
const run = (dir, ...args) =>
  spawnSync(process.execPath, [path, ...args], { cwd: dir, timeout: 10000, encoding: "utf8", env: {} });
test("local collection reads ordered independent files, refuses changes, preserves outputs and hides malformed data", (t) => {
  const dir = scratch(t);
  assert.equal(run(dir, "examples", "test", "clean").status, 0);
  const p = "test/Plan.json",
    readings = "test/Readings.json";
  const answer = run(dir, "check", p, readings, "review.json");
  assert.equal(answer.status, 0);
  assert.equal(statSync(join(dir, "review.json")).mode & 0o077, 0);
  assert.equal(run(dir, "verify", p, readings, "review.json").status, 0);
  const brief = run(dir, "handover", p, readings);
  assert.equal(brief.status, 0);
  assert.match(brief.stdout, /Ready for independent review/);
  assert.match(brief.stdout, /No original copy/);
  assert.doesNotMatch(brief.stdout, /JOB-|LIST-|ADDRESS-|READ-|AUDIT-/);
  assert.equal(run(dir, "guard", p, readings, "review.json", "note.txt").status, 0);
  assert.match(readFileSync(join(dir, "note.txt"), "utf8"), /match the selected report/);
  assert.equal(statSync(join(dir, "note.txt")).mode & 0o077, 0);
  assert.equal(run(dir, "handover", p, readings, "note.txt").status, 2);
  assert.equal(run(dir, "check", p, readings, "review.json").status, 2);
  const list = JSON.parse(readFileSync(join(dir, readings))).readings;
  mkdirSync(join(dir, "drop"));
  const save = (i, data) =>
    writeFileSync(join(dir, "drop", String(i).padStart(6, "0") + ".json"), JSON.stringify(data));
  save(1, list[0]);
  const partial = run(dir, "check", p, "drop");
  assert.equal(partial.status, 1);
  assert.equal(JSON.parse(partial.stdout).tally.unknown, 11);
  save(3, list[2]);
  assert.equal(run(dir, "check", p, "drop").status, 2);
  list.forEach((row, i) => save(i + 1, row));
  assert.equal(run(dir, "check", p, "drop").status, 0);
  const conflict = { ...list[0], at: list[0].at + 1, events: list[0].events.slice(0, 2) };
  save(13, conflict);
  const changed = run(dir, "check", p, "drop");
  assert.equal(changed.status, 1);
  assert.equal(JSON.parse(changed.stdout).rows[0].code, "changed");
  const guarded = run(dir, "guard", p, "drop", "review.json");
  assert.equal(guarded.status, 1);
  assert.match(guarded.stdout, /Hold the group/);
  const shrunk = JSON.parse(readFileSync(join(dir, p)));
  shrunk.plans.shift();
  writeFileSync(join(dir, "smaller.json"), JSON.stringify(shrunk));
  const rejected = run(dir, "guard", p, "drop", "smaller.json");
  assert.equal(rejected.status, 2);
  assert.equal(rejected.stdout, "");
  assert.doesNotMatch(rejected.stderr, /smaller|Plan.json/);
  symlinkSync(join(dir, readings), join(dir, "link"));
  assert.equal(run(dir, "check", p, "link").status, 2);
  const collect = source(join(dir, "drop")),
    plan = JSON.parse(readFileSync(join(dir, p)));
  assert.throws(() => collect(plan, () => plan.plans[0].until));
  writeFileSync(join(dir, "broken"), '{"sensitive":"never-display"');
  const broken = run(dir, "check", p, "broken");
  assert.equal(broken.status, 2);
  assert.doesNotMatch(broken.stderr + broken.stdout, /never-display|sensitive|broken|Plan.json/);
});
test("foreground watch exits at permission expiry even when the next poll is later", (t) => {
  const dir = scratch(t);
  const t0 = Math.floor(Date.now() / 1000);
  const { plan, log } = makeExamples("clean", t0);
  plan.plans[0].until = t0 + 3;
  writeFileSync(join(dir, "plan"), JSON.stringify(plan));
  writeFileSync(join(dir, "log"), JSON.stringify(log));
  const result = run(dir, "follow", "plan", "log", "60");
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).tally.review, 12);
  assert.match(result.stderr, /permission window ended/);
});
