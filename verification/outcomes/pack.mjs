import { checkOutcome, validPlan, workflows } from "./check.mjs";
import { example, scenarios } from "./examples.mjs";

function requireData(ok) {
  if (!ok)
    throw Error(
      "Use one complete plan set and its separate readings. Check scope, references and file limits.",
    );
}
export function makeExamples(mode, now) {
  const cases = Object.keys(scenarios).map((k) => example(k, mode, now));
  return {
    plan: { format: "ln-outcomes/1", scope: "example", plans: cases.map((c) => c.plan) },
    log: { format: "ln-observations/1", scope: "example", readings: cases.flatMap((c) => c.readings) },
  };
}
export function inspect(plan, log, now) {
  requireData(Number.isSafeInteger(now) && now > 0 && now <= 253402300799);
  requireData(
    plan &&
      plan.format === "ln-outcomes/1" &&
      Object.keys(plan).length === 3 &&
      Array.isArray(plan.plans) &&
      plan.plans.length &&
      plan.plans.length <= 200 &&
      ["example", "private-test"].includes(plan.scope),
  );
  requireData(
    log &&
      log.format === "ln-observations/1" &&
      Object.keys(log).length === 3 &&
      Array.isArray(log.readings) &&
      log.readings.length <= 5000 &&
      log.scope === plan.scope,
  );
  const grouped = new Map(),
    ids = new Map();
  for (const p of plan.plans) {
    requireData(validPlan(p) && p.scope === plan.scope && !grouped.has(p.id));
    grouped.set(p.id, []);
  }
  for (const r of log.readings) {
    requireData(r && grouped.has(r.id) && r.scope === plan.scope);
    grouped.get(r.id).push(r);
    requireData(Array.isArray(r.events) && r.events.length <= 32);
    // The same observer's receipt cannot explain two jobs. Repeated full
    // snapshots within a job must keep their original receipt identities.
    for (const e of r.events) {
      requireData(e && typeof e.record === "string" && typeof r.observer === "string");
      const key = JSON.stringify([r.observer, e.record]);
      requireData(!ids.has(key) || ids.get(key) === r.id);
      ids.set(key, r.id);
    }
  }
  const rows = plan.plans.map((p, i) => {
    const result = checkOutcome(p, grouped.get(p.id), now);
    return {
      position: i + 1,
      kind: p.kind,
      task: workflows[p.kind].name,
      checkpoint: workflows[p.kind].steps[result.step ?? -1]?.[1] || null,
      ...result,
    };
  });
  const tally = { review: 0, unknown: 0, stop: 0, reopened: 0 };
  for (const r of rows) {
    tally[r.status]++;
    if (r.reopened) tally.reopened++;
  }
  const order = { stop: 0, unknown: 1, review: 2 };
  rows.sort(
    (a, b) =>
      Number(b.reopened) - Number(a.reopened) ||
      order[a.status] - order[b.status] ||
      (a.expires || 0) - (b.expires || 0) ||
      a.position - b.position,
  );
  return {
    format: "ln-outcome-review/1",
    scope: plan.scope,
    checkedAt: now,
    tally,
    rows,
    notice:
      "A comparison of supplied test records only. A person must verify the sources and decide. This file grants no approval.",
  };
}

// Inputs are append-only during one foreground session. A truncated or
// reordered history cannot make a previous problem disappear.
export function requireExtension(previous, log) {
  requireData(
    Array.isArray(log?.readings) &&
      previous.length <= log.readings.length &&
      previous.every((event, i) => JSON.stringify(event) === JSON.stringify(log.readings[i])),
  );
}
export function nextDeadline(plan, report, now) {
  return Math.min(
    ...plan.plans.map((p) => p.until).filter((t) => t > now),
    ...report.rows.map((r) => r.expires).filter((t) => t > now),
  );
}
export function allowed(plan, now) {
  requireData(
    plan?.format === "ln-outcomes/1" &&
      Array.isArray(plan.plans) &&
      plan.plans.length > 0 &&
      plan.plans.length <= 200 &&
      plan.plans.every((p) => validPlan(p) && p.from <= now && now < p.until),
  );
}

// Fingerprints bind a saved summary to the selected input pair and to the
// time used by the checker. They cannot certify the origin of either file.
export async function snapshot(plan, log, when) {
  const report = inspect(plan, log, when);
  const bytes = new TextEncoder().encode(JSON.stringify([report.format, plan, log, when]));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const fingerprint = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
  return { ...report, fingerprint };
}

export async function compareSummary(plan, log, saved, now) {
  if (
    !saved ||
    saved.format !== "ln-outcome-review/1" ||
    !Number.isSafeInteger(saved.checkedAt) ||
    saved.checkedAt <= 0 ||
    saved.checkedAt > now ||
    typeof saved.fingerprint !== "string" ||
    !/^[0-9a-f]{64}$/.test(saved.fingerprint)
  )
    return "invalid";
  const atTime = await snapshot(plan, log, saved.checkedAt);
  if (JSON.stringify(atTime) !== JSON.stringify(saved)) return "different";
  const current = inspect(plan, log, now);
  return JSON.stringify(current.rows) === JSON.stringify(atTime.rows) ? "matches" : "changed";
}
