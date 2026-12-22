import { workflows, notices } from "./check.mjs";

// The plain text summary is intentionally independent of anything displayed
// in the interface, including local file names, filters and detailed amounts.
export function groupAdvice(report) {
  if (report.tally.stop)
    return [
      "Hold the group",
      "Resolve every conflict before handover. A matching task cannot clear a different one.",
    ];
  if (report.tally.unknown)
    return [
      "Leave the group open",
      "Get complete, current evidence. Keep the existing tasks on hold until then.",
    ];
  return [
    "Ready for independent review",
    "A person still needs to check the sources, limits and versions. No action has been approved.",
  ];
}

export function baselineNote(basis) {
  if (basis === "history")
    return "The plan and earlier readings match the selected report. Use the current result.";
  if (basis === "plan")
    return "The whole plan matches the selected original. Check the separate evidence history.";
  return "No original copy was compared. Confirm that every required task and earlier reading is present.";
}

export function handoverText(report, basis) {
  const [decision, next] = groupAdvice(report);
  const counts = report.tally;
  const firstExpiry = Math.min(...report.rows.filter((r) => r.expires).map((r) => r.expires));
  const until = Number.isFinite(firstExpiry)
    ? "Recheck before " + new Date(firstExpiry * 1000).toISOString() + " or whenever a record changes."
    : "There is no complete set of current matches.";
  return [
    report.scope === "example" ? "Practice handover · Invented examples" : "Private test · Group handover",
    "Checked " + new Date(report.checkedAt * 1000).toISOString(),
    decision,
    next,
    counts.stop +
      " stopped · " +
      counts.unknown +
      " unclear · " +
      counts.review +
      " for review · " +
      counts.reopened +
      " reopened",
    until,
    report.notice,
    baselineNote(basis),
    ...report.rows.map((r) =>
      [
        "",
        "Plan " + r.position + " · " + r.task + (r.reopened ? " · Reopened" : ""),
        r.title,
        r.checkpoint ? "Check " + r.checkpoint + "." : "",
        r.next,
      ]
        .filter((s, i) => i === 0 || s)
        .join("\n"),
    ),
  ].join("\n");
}

const dollars = (cents) => "$" + (cents / 100).toFixed(2);
export function spendNote(plan, log, report) {
  const agents = report.rows.filter((r) => r.kind === "agent");
  if (!agents.length) return "";
  if (plan.format !== "ln-outcomes/2")
    return "Only individual agent limits were checked. This plan has no shared budget.";
  const trusted = new Set(
    agents
      .filter((r) => r.status === "review" || ["budget", "unsettled"].includes(r.code))
      .map((r) => plan.plans[r.position - 1].id),
  );
  const latest = new Map();
  for (const r of log.readings) if (trusted.has(r.id)) latest.set(r.id, r.events.at(-1).value);
  const sum = [...latest.values()].reduce((a, b) => a + b, 0);
  const total = "Verified subtotal " + dollars(sum) + " · Shared limit " + dollars(plan.agentBudget) + ". ";
  const over = sum > plan.agentBudget ? dollars(sum - plan.agentBudget) + " above the limit. " : "";
  const missing = agents.length - trusted.size;
  return (
    total +
    over +
    (missing
      ? "Excluded " + missing + " unresolved task(s). Total cost unknown."
      : "Counted each task once. This check cannot freeze a payment.")
  );
}

export function detailsFor(plan, log, row) {
  // Do not show unvalidated data from a failed input or from another source.
  if (["input", "source", "time", "closed", "plan", "missing"].includes(row.code))
    return [notices[row.code][1]];
  const task = plan.plans[row.position - 1];
  const readings = log.readings.filter((r) => r.id === task.id);
  const reading = readings[row.observations - 1];
  if (!reading || !Array.isArray(reading.events)) return ["Observation unavailable."];
  const def = workflows[task.kind];
  const line = (s) => {
    if (!s) return "absent";
    const spec = def.steps.find(([step]) => step === s.step);
    const value =
      ["limit", "cents"].includes(spec?.[2]) && Number.isSafeInteger(s.value)
        ? dollars(s.value)
        : String(s.value);
    return [
      spec?.[1] || "Unexpected action",
      s.by,
      s.to,
      s.subject || task.subject,
      value,
      s.record,
      s.result,
      s.at && new Date(s.at * 1000).toISOString(),
    ]
      .filter(Boolean)
      .join(" · ");
  };
  const previous = readings[row.observations - 2];
  const count = Math.max(task.steps.length, reading.events.length);
  return Array.from({ length: count }, (_, i) => {
    // The checker returns at the first fault. Later event text may be arbitrary.
    if (row.step !== null && i > row.step) return "Unchecked after the first conflict.";
    const before = previous?.events[i];
    return [
      "Expected " + line(task.steps[i]),
      before && row.code === "changed" && i === row.step ? "Earlier " + line(before) : "",
      "Observed " + line(reading.events[i]),
    ]
      .filter(Boolean)
      .join("\n");
  });
}
