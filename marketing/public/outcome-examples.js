import { workflows } from "./outcome-engine.js";

// All values are invented. Labels translate short reference codes for readers.
export const scenarios = {
  signup: [
    "An address was swapped",
    "The page thanked the visitor, but the list saved a different test address.",
    "save",
    "value",
    "ADDRESS-9",
  ],
  agent: [
    "An agent went over budget",
    "A $5 test limit was approved. The activity record shows a larger cost.",
    "cost",
    "value",
    710,
  ],
  payment: [
    "A payment was recorded twice",
    "The order total looks right on screen. A second capture appears in the test records.",
    "capture",
    "duplicate",
  ],
  crm: [
    "A lead went to the wrong team",
    "The lead was saved. The person waiting for it would never see it.",
    "assign",
    "to",
    "TEAM-2",
  ],
  order: [
    "The store reserved too few items",
    "The order says three units. The stock system reserved only two.",
    "reserve",
    "value",
    2,
  ],
  refund: [
    "The credit is short",
    "The refund request was for $84. The credit in the test account is smaller.",
    "credit",
    "value",
    4800,
  ],
  email: [
    "A receipt is missing",
    "A mail service accepted the example. The test inbox has no matching entry.",
    "receive",
    "missing",
  ],
  code: [
    "The author checked their own work",
    "The change looks complete. Its author also produced the test result.",
    "verify",
    "by",
    "MAKER-1",
  ],
  website: [
    "The button opened the wrong page",
    "The button responds, but visitors reach a page the agency never intended.",
    "arrive",
    "value",
    "PAGE-8",
  ],
  automation: [
    "The last step ran too soon",
    "All three steps appear in the log. The result was saved before processing finished.",
    "process",
    "reorder",
  ],
  handover: [
    "The version changed at handover",
    "The reviewer saw version 12. The client received version 11.",
    "accept",
    "value",
    "BUILD-11",
  ],
  enterprise: [
    "One person approved twice",
    "The log has two approvals. Both came from the same person.",
    "second",
    "by",
    "REVIEW-1",
  ],
};
export const variations = {
  problem: "Find the problem",
  clean: "Check a repair",
  partial: "Incomplete evidence",
  later: "Late duplicate",
  changed: "Changed record",
  stale: "Expired reading",
};
export const exampleTime = 1797897600;
const actors = ["OWNER-1", "MAKER-1", "REVIEW-2", "OPS-1"];
const values = {
  address: "ADDRESS-7",
  units: 3,
  cents: 8400,
  limit: 500,
  page: "PAGE-4",
  pass: true,
  button: "BUTTON-1",
  test: "TEST-6",
  outcome: "RESULT-1",
  message: "MAIL-6",
  version: "BUILD-12",
  action: "ACTION-5",
  lead: "LEAD-8",
  job: "JOB-3",
};
const targets = {
  website: ["SITE-1", "SITE-1", "SITE-1"],
  signup: ["FORM-1", "FORM-1", "LIST-1"],
  payment: ["SHOP-1", "TEST-1", "BOOK-1"],
  crm: ["FORM-1", "SALES-1", "TEAM-1"],
  order: ["SHOP-1", "STOCK-1", "DEPOT-1"],
  refund: ["SHOP-1", "TEST-1", "BOOK-1"],
  email: ["OUTBOX-1", "SERVER-1", "INBOX-1"],
  code: ["SCOPE-1", "BUILD-12", "BUILD-12"],
  agent: ["TASK-1", "TASK-1", "TASK-1", "BUDGET-1"],
  automation: ["INPUT-1", "WORK-1", "RESULT-1"],
  handover: ["JOB-1", "JOB-1", "JOB-1"],
  enterprise: ["SITE-1", "SITE-1", "SITE-1", "SITE-1"],
};
export function example(kind, mode = "problem", now = exampleTime) {
  if (!Object.hasOwn(scenarios, kind) || !Object.hasOwn(variations, mode))
    throw Error("Unknown example");
  const def = workflows[kind],
    position = Object.keys(scenarios).indexOf(kind) + 1;
  const repair = ["clean", "changed", "later", "stale"].includes(mode);
  const build = repair ? "BUILD-13" : "BUILD-12";
  const common = {
    kind,
    id: "JOB-" + (position + (repair ? 100 : 0)),
    build,
    observer: "AUDIT-8",
    scope: "example",
  };
  const steps = def.steps.map(([step, , unit], i) => ({
    step,
    by:
      step === "first" ? "REVIEW-1" : step === "accept" && kind === "handover" ? "CLIENT-1" : actors[i],
    to: targets[kind][i] === "BUILD-12" ? build : targets[kind][i],
    value: unit === "version" ? build : values[unit],
  }));
  const subject = "ITEM-" + position;
  const plan = {
    format: "ln-outcome-plan/1",
    ...common,
    subject,
    from: now - 7200,
    until: now + 86400,
    maxAge: 3600,
    steps,
  };
  const events = steps.map((s, i) => ({
    ...s,
    subject,
    at: now - 4000 + i,
    record: "READ-" + ((repair ? 5000 : 0) + position * 100 + i),
    result: "done",
  }));
  const reading = { format: "ln-outcome-reading/1", ...common, complete: true, at: now - 120, events };
  const readings = [reading];
  const [, , key, change, value] = scenarios[kind];
  if (mode === "problem") {
    const i = steps.findIndex((s) => s.step === key);
    if (change === "duplicate") events.splice(i + 1, 0, { ...events[i], record: "MORE-" + position });
    else if (change === "missing") events.splice(i, 1);
    else if (change === "reorder") {
      const at = events[i].at;
      [events[i], events[i + 1]] = [
        { ...events[i + 1], at },
        { ...events[i], at: at + 1 },
      ];
    } else events[i][change] = value;
  } else if (mode === "partial") {
    reading.complete = false;
    events.pop();
  } else if (mode === "stale") reading.at = now - 3600;
  else if (mode === "changed" || mode === "later") {
    const fresh = events.map((e) => ({ ...e }));
    if (mode === "changed") fresh[0].record = "NEW-" + position;
    else fresh.push({ ...fresh.at(-1), at: now - 5, record: "MORE-" + position });
    readings.push({ ...reading, at: now - 1, events: fresh });
  }
  return { plan, readings };
}
