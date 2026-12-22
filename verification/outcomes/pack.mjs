import { checkOutcome, validPlan, workflows, exact, whole } from "./check.mjs";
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
// New plans may bind all agent tasks to one shared limit. The original
// three-field exchange remains readable and cannot silently carry a limit.
function checkSet(plan) {
  requireData(
    (exact(plan, ["format", "scope", "plans"]) && plan.format === "ln-outcomes/1") ||
      (exact(plan, ["format", "scope", "plans", "agentBudget"]) &&
        plan.format === "ln-outcomes/2" &&
        whole(plan.agentBudget, 0, 200000000000)),
  );
  requireData(
    Array.isArray(plan.plans) &&
      plan.plans.length &&
      plan.plans.length <= 200 &&
      ["example", "private-test"].includes(plan.scope) &&
      plan.plans.every((p) => validPlan(p) && p.scope === plan.scope) &&
      new Set(plan.plans.map((p) => p.id)).size === plan.plans.length &&
      (plan.format === "ln-outcomes/1" || plan.plans.some((p) => p.kind === "agent")),
  );
}

// Changing only job and receipt numbers cannot make duplicate work independent.
function holdRelated(rows, plans, grouped, budget) {
  const key = (p) => [p.kind, p.subject, p.build].join("/");
  const counts = new Map();
  for (const p of plans) counts.set(key(p), (counts.get(key(p)) || 0) + 1);
  const agents = [];
  let confirmed = 0;
  for (const [i, p] of plans.entries()) {
    const row = rows[i];
    if (counts.get(key(p)) > 1 && row.status === "review") {
      Object.assign(row, {
        status: "stop",
        code: "overlap",
        title: "One task appears in more than one plan",
        next: "Reconcile the item and version. Use distinct item numbers for distinct actions. Keep repeat readings with the original plan.",
      });
    }
    if (p.kind !== "agent") continue;
    agents.push(row);
    // Only the final, fully checked, cumulative reading counts. A repeated
    // observation of the same transaction cannot increase recorded spend.
    if (row.status === "review") confirmed += grouped.get(p.id).at(-1).events.at(-1).value;
  }
  if (budget === undefined) return;
  const excess = confirmed > budget;
  if (!excess && agents.every((row) => row.status === "review")) return;
  for (const row of agents) {
    if (row.status !== "review") continue;
    Object.assign(
      row,
      excess
        ? {
            status: "stop",
            code: "budget",
            title: "Shared spending limit exceeded",
            next: "Stop further spending. Compare the combined costs with the agreed limit before any new work.",
          }
        : {
            status: "unknown",
            code: "unsettled",
            title: "Shared spending is unresolved",
            next: "Resolve the other agent records before relying on this check. No further spending is authorized.",
          },
    );
  }
}
export function inspect(plan, log, now) {
  requireData(Number.isSafeInteger(now) && now > 0 && now <= 253402300799);
  checkSet(plan);
  requireData(
    exact(log, ["format", "scope", "readings"]) &&
      log.format === "ln-observations/1" &&
      Array.isArray(log.readings) &&
      log.readings.length <= 5000 &&
      log.scope === plan.scope,
  );
  const grouped = new Map(),
    ids = new Map();
  for (const p of plan.plans) {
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
  holdRelated(rows, plan.plans, grouped, plan.agentBudget);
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
  checkSet(plan);
  requireData(Number.isSafeInteger(now) && plan.plans.every((p) => p.from <= now && now < p.until));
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

// A handover can be rechecked against a longer cumulative log. Only compare
// progress after reproducing the saved receipt for that exact earlier prefix.
// If the first failure stopped an old check early, its true length can be
// ambiguous. Decline to infer progress in that case.
export async function compareProgress(plan, log, saved, now) {
  const state = await compareSummary(plan, log, saved, now);
  if (state !== "different" || !Array.isArray(saved.rows) || saved.rows.length !== plan.plans.length)
    return { state };
  let prefix = 0;
  for (const row of saved.rows) {
    if (!whole(row?.observations, 0, 744)) return { state };
    prefix += row.observations;
  }
  if (prefix >= log.readings.length) return { state };
  const before = { ...log, readings: log.readings.slice(0, prefix) };
  const prior = await snapshot(plan, before, saved.checkedAt);
  if (JSON.stringify(prior) !== JSON.stringify(saved)) return { state };
  const older = new Map(prior.rows.map((r) => [r.position, r]));
  const change = { state: "extended", added: log.readings.length - prefix, lost: [], gained: [] };
  for (const row of inspect(plan, log, now).rows) {
    const earlier = older.get(row.position);
    if (earlier.status === "review" && row.status !== "review") change.lost.push(row.position);
    if (earlier.status !== "review" && row.status === "review") change.gained.push(row.position);
  }
  return change;
}

// A copy held by the reviewer before the work began can reveal a missing
// task, a new budget or a rewritten step even if both current files agree.
// Object key order is unimportant. Task order and every expected value matter.
export function requireOriginalPlan(plan, original) {
  checkSet(plan);
  checkSet(original);
  const ordered = (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((k) => [k, value[k]]),
        )
      : value;
  requireData(JSON.stringify(plan, ordered) === JSON.stringify(original, ordered));
}

export async function checkBaseline(plan, log, saved, now) {
  if (saved?.format === "ln-outcome-review/1") {
    const { state } = await compareProgress(plan, log, saved, now);
    requireData(["matches", "extended", "changed"].includes(state));
    return "history";
  }
  requireOriginalPlan(plan, saved);
  return "plan";
}
