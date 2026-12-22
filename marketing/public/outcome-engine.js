// No network, storage, model or clock access. Plans and independent readings
// are separate inputs. Only the owner of the calling process supplies "now".
const route = (name, question, repair, steps, separate = []) => ({
  name,
  question,
  repair,
  steps,
  separate,
});
export const workflows = {
  website: route(
    "Website change",
    "Does the button take visitors to the right page?",
    "Check where the button leads and which version loaded. Record the page the browser actually reached.",
    [
      ["click", "Button used", "button"],
      ["arrive", "Page reached", "page"],
      ["visible", "Expected content visible", "pass"],
    ],
  ),
  signup: route(
    "Signup form",
    "Was the same test address saved in the right list?",
    "Compare the test address entered with the saved entry. Reconcile any earlier attempt before trying again.",
    [
      ["enter", "Test address entered", "address"],
      ["reply", "Confirmation shown", "pass"],
      ["save", "Test address saved", "address"],
    ],
  ),
  payment: route(
    "Test payment",
    "Does the captured amount match the order and the ledger?",
    "Compare the order, processor and accounting records in test mode. Do not charge again.",
    [
      ["order", "Order total", "cents"],
      ["capture", "Test amount captured", "cents"],
      ["ledger", "Payment recorded", "cents"],
    ],
  ),
  crm: route(
    "Sales lead",
    "Did this lead reach the assigned team?",
    "Check the routing rule and the saved owner on the same lead. Resolve duplicates before any outreach.",
    [
      ["intake", "Lead received", "lead"],
      ["create", "Lead saved", "lead"],
      ["assign", "Lead routed to team", "lead"],
    ],
  ),
  order: route(
    "Store order",
    "Were the right quantities reserved and dispatched?",
    "Compare the order line, stock reservation and dispatch record. Reconcile the stock change before retrying.",
    [
      ["order", "Quantity ordered", "units"],
      ["reserve", "Stock reserved", "units"],
      ["dispatch", "Test dispatch recorded", "units"],
    ],
  ),
  refund: route(
    "Store refund",
    "Does the test refund balance across all three records?",
    "Trace the original order, the refund and the credit. Reconcile the discrepancy without issuing another refund.",
    [
      ["authorize", "Refund authorized", "cents"],
      ["refund", "Test refund recorded", "cents"],
      ["credit", "Customer credit recorded", "cents"],
    ],
    [[0, 1]],
  ),
  email: route(
    "Test email",
    "Did the matching message reach the intended test inbox?",
    "Find the same message reference at the destination. An accepted send alone cannot prove arrival.",
    [
      ["queue", "Message queued", "message"],
      ["accept", "Mail service accepted it", "message"],
      ["receive", "Test inbox received it", "message"],
    ],
  ),
  code: route(
    "AI software change",
    "Did a separate test check the exact change against the requirement?",
    "Compare the build and requirement references. Have a separate tester reproduce the result on this version.",
    [
      ["spec", "Requirement agreed", "test"],
      ["build", "Change prepared", "test"],
      ["verify", "Independent test passed", "test"],
    ],
    [[1, 2]],
  ),
  agent: route(
    "AI permissions",
    "Did the agent deliver the agreed result within its permission and budget?",
    "Stop further actions. Have the owner inspect the permission, target, spend and any attempted extra action.",
    [
      ["permit", "Owner allowed the action", "action"],
      ["execute", "Agent used its permission", "action"],
      ["effect", "Separate result observed", "outcome"],
      ["cost", "Total cost within limit", "limit"],
    ],
    [
      [0, 1],
      [1, 2],
      [1, 3],
    ],
  ),
  automation: route(
    "Automated workflow",
    "Did every required step finish once and in order?",
    "Start with the first missing or repeated step. Check its effect before restarting the workflow.",
    [
      ["start", "Input accepted", "job"],
      ["process", "Work performed", "job"],
      ["finish", "Result saved", "job"],
    ],
  ),
  handover: route(
    "Agency handover",
    "Did the reviewer and client see the same version?",
    "Withdraw the disputed version from consideration and compare the submitted, reviewed and accepted work.",
    [
      ["submit", "Work submitted", "version"],
      ["review", "Separate review recorded", "version"],
      ["accept", "Customer decision recorded", "version"],
    ],
    [
      [0, 1],
      [0, 2],
      [1, 2],
    ],
  ),
  enterprise: route(
    "Company approval",
    "Did two independent people authorize the exact change before release?",
    "Check both approval records, the people responsible, and the release order. Stop on missing separation.",
    [
      ["request", "Change requested", "version"],
      ["first", "First approval", "version"],
      ["second", "Second approval", "version"],
      ["release", "Approved change released", "version"],
    ],
    [
      [0, 1],
      [0, 2],
      [1, 2],
      [1, 3],
      [2, 3],
    ],
  ),
};

export const notices = {
  input: [
    "Cannot read this check",
    "Check the file format, sizes and reference codes. Use no private text.",
  ],
  plan: [
    "Invalid plan",
    "Check the required steps, matching values and independent roles with the owner.",
  ],
  closed: [
    "Outside the time allowed",
    "Stop. Obtain new permission before collecting further evidence.",
  ],
  missing: ["No independent reading", "Ask the observer for a complete reading of the agreed version."],
  source: [
    "Wrong source or version",
    "Check the job, scope, version and observer against the original plan.",
  ],
  time: [
    "Timing conflict",
    "Check the order of events and the time window before relying on this evidence.",
  ],
  changed: [
    "Earlier evidence changed",
    "Keep both readings. Have the observer reconcile the original entries.",
  ],
  repeated: ["Repeated record", "Reconcile duplicate effects. Do not run the action again."],
  extra: [
    "Unexpected action",
    "Investigate the additional action and verify the limits before continuing.",
  ],
  order: [
    "Steps out of order",
    "Compare the sequence with the approved plan and check any earlier side effects.",
  ],
  actor: ["Wrong person or tool", "Check who took the action and whether that role was authorized."],
  subject: ["Wrong item or request", "Check the original item, account or order reference."],
  target: ["Wrong destination", "Check the destination of the first conflicting action."],
  value: ["Result differs", "Compare the expected value with the independently observed value."],
  limit: ["Spending limit exceeded", "Stop further spending and reconcile the recorded cost."],
  rejected: [
    "Action refused or failed",
    "Find the reason and reconcile any side effect before trying again.",
  ],
  incomplete: [
    "Reading incomplete",
    "A partial reading cannot establish the result. Get a complete observation.",
  ],
  stale: [
    "Reading is too old",
    "Request a fresh observation within the allowed time. Do not repeat the action.",
  ],
  absent: [
    "Required step missing",
    "Check the missing step against the independent destination record.",
  ],
  match: [
    "Ready for human review",
    "Check the source, scope and limits yourself. No approval or release has been made.",
  ],
};

export const exact = (v, keys) =>
  v &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  Object.keys(v).length === keys.length &&
  keys.every((k) => Object.hasOwn(v, k));
export const whole = (v, low, high) => Number.isSafeInteger(v) && v >= low && v <= high;
const stamp = (n) => whole(n, 1, 253402300799);
const ref = (v) => typeof v === "string" && /^[A-Z]{1,10}-[0-9]{1,8}$/.test(v);
const point = (s, kind) =>
  ref(s.by) &&
  ref(s.to) &&
  (kind === "pass"
    ? s.value === true
    : kind === "limit"
      ? whole(s.value, 0, 1000000000)
      : ["cents", "units"].includes(kind)
        ? whole(s.value, 1, 1000000000)
        : ref(s.value));

export function validPlan(p) {
  if (
    !exact(p, [
      "format",
      "scope",
      "id",
      "subject",
      "build",
      "kind",
      "observer",
      "from",
      "until",
      "maxAge",
      "steps",
    ]) ||
    p.format !== "ln-outcome-plan/1" ||
    !["example", "private-test"].includes(p.scope) ||
    !ref(p.id) ||
    !ref(p.subject) ||
    !ref(p.build) ||
    !ref(p.observer) ||
    typeof p.kind !== "string" ||
    !Object.hasOwn(workflows, p.kind) ||
    !stamp(p.from) ||
    !stamp(p.until) ||
    !whole(p.until - p.from, 1, 31 * 86400) ||
    !whole(p.maxAge, 1, 86400) ||
    !Array.isArray(p.steps)
  )
    return false;
  const def = workflows[p.kind];
  if (p.steps.length !== def.steps.length) return false;
  const values = new Map();
  for (const [i, [name, , unit]] of def.steps.entries()) {
    const row = p.steps[i];
    if (
      !exact(row, ["step", "by", "to", "value"]) ||
      row.step !== name ||
      !point(row, unit) ||
      row.by === p.observer ||
      (values.has(unit) && values.get(unit) !== row.value)
    )
      return false;
    if (unit === "version" && row.value !== p.build) return false;
    values.set(unit, row.value);
  }
  const [first, second, third] = p.steps;
  if (["website", "handover", "enterprise"].includes(p.kind) && p.steps.some((s) => s.to !== first.to))
    return false;
  if (["agent", "signup"].includes(p.kind) && first.to !== second.to) return false;
  if (p.kind === "agent" && first.to !== third.to) return false;
  if (p.kind === "code" && (second.to !== p.build || third.to !== p.build)) return false;
  return def.separate.every(([i, j]) => p.steps[i].by !== p.steps[j].by);
}

const eventKeys = ["step", "subject", "by", "to", "value", "at", "record", "result"];
const isEvent = (e) =>
  exact(e, eventKeys) &&
  typeof e.step === "string" &&
  /^[a-z]{1,20}$/.test(e.step) &&
  ref(e.subject) &&
  ref(e.by) &&
  ref(e.to) &&
  ref(e.record) &&
  stamp(e.at) &&
  ["done", "failed"].includes(e.result) &&
  (ref(e.value) || typeof e.value === "boolean" || whole(e.value, 0, 1000000000));
const readingKeys = ["format", "scope", "id", "build", "kind", "observer", "at", "complete", "events"];
const same = (a, b) => eventKeys.every((k) => a[k] === b[k]);
const blockers = new Set([
  "changed",
  "repeated",
  "order",
  "extra",
  "actor",
  "target",
  "subject",
  "value",
  "limit",
  "rejected",
  "absent",
]);
export function checkOutcome(plan, readings, now) {
  let count = 0,
    previous = null,
    earlierMatch = false;
  function result(code, atStep = null) {
    const status = code === "match" ? "review" : blockers.has(code) ? "stop" : "unknown";
    const [title, advice] = notices[code];
    return {
      status,
      code,
      title,
      step: atStep,
      observations: count,
      reopened: earlierMatch && count > 1 && status !== "review",
      next: status === "stop" ? workflows[plan.kind].repair : advice,
      expires: status === "review" ? Math.min(plan.until, previous.at + plan.maxAge) : null,
    };
  }
  if (!validPlan(plan)) return result("plan");
  if (!stamp(now) || !Array.isArray(readings) || readings.length > 744) return result("input");
  if (now < plan.from || now >= plan.until) return result("closed");
  if (!readings.length) return result("missing");
  const def = workflows[plan.kind];
  const keys = new Set(plan.steps.map((s) => s.step));
  for (const r of readings) {
    count++;
    if (
      !exact(r, readingKeys) ||
      r.format !== "ln-outcome-reading/1" ||
      !stamp(r.at) ||
      typeof r.complete !== "boolean" ||
      !Array.isArray(r.events) ||
      r.events.length > 32
    )
      return result("input");
    if (["scope", "id", "build", "kind", "observer"].some((k) => r[k] !== plan[k]))
      return result("source");
    if (r.at > now || r.at < plan.from || (previous && r.at <= previous.at)) return result("time");
    const records = new Set(),
      steps = new Set();
    for (const [i, e] of r.events.entries()) {
      if (!isEvent(e)) return result("input", i);
      if (e.at < plan.from || e.at > r.at || (i && e.at < r.events[i - 1].at)) return result("time", i);
      if (records.has(e.record) || steps.has(e.step)) return result("repeated", i);
      records.add(e.record);
      steps.add(e.step);
      if (!keys.has(e.step)) return result("extra", i);
      if (previous?.events[i] && !same(e, previous.events[i])) return result("changed", i);
      const expected = plan.steps[i];
      if (e.step !== expected.step) return result("order", i);
      if (e.subject !== plan.subject) return result("subject", i);
      if (e.by !== expected.by) return result("actor", i);
      if (e.to !== expected.to) return result("target", i);
      if (def.steps[i][2] === "limit") {
        if (!whole(e.value, 0, 1000000000) || e.value > expected.value) return result("limit", i);
      } else if (e.value !== expected.value) return result("value", i);
      if (e.result !== "done") return result("rejected", i);
    }
    if (previous && r.events.length < previous.events.length) return result("changed", r.events.length);
    if (r.complete && r.events.length !== plan.steps.length) return result("absent", r.events.length);
    previous = r;
    if (r.complete) earlierMatch = true;
  }
  if (now - previous.at >= plan.maxAge) return result("stale");
  return result(previous.complete ? "match" : "incomplete");
}
