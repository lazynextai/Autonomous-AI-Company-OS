// A replayable, invented exercise. The plan and the recorded steps are
// evaluated by the same checker the offline owner uses. No external calls.
import { checkOutcome, workflows, exact, whole } from "./outcome-engine.js";
import { example, exampleTime } from "./outcome-examples.js";
import { topics, topicCode, decodeTopics } from "./goals.js";
import { parseFile } from "./outcome-input.js";

export const defaults = { cap: 500, spent: 710 };
export const maxMoves = 240;
export function cents(text) {
  const m = /^(0|[1-9]\d{0,5})(?:\.(\d{1,2}))?$/.exec(String(text).trim());
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] || "").padEnd(2, "0"));
}
export const usd = (n) => "$" + (n / 100).toFixed(2);
export function goalBudget(text) {
  if (
    typeof text !== "string" ||
    text.length > 320 ||
    (text.match(/\$/g) || []).length !== 2 ||
    /[-+]\s*\$|[€₹£]/.test(text)
  )
    return null;
  // Interpret only an explicit pair in dollars. Always show both fields
  // before a run, even for recognized phrasing.
  const amount = String.raw`\$(\d+(?:\.\d{1,2})?)`;
  for (const [rule, reversed] of [
    [`${amount}\\s*(?:versus|vs\\.?|against|of)\\s*(?:an?\\s+)?${amount}\\s*(?:cap|budget|limit)\\b`, false],
    [
      `\\b(?:spent|cost)\\s+${amount}\\s*(?:,|and|with)?\\s*(?:cap|limit|budget)(?: of)?\\s+${amount}(?![\\w.]|,\\d)`,
      false,
    ],
    [
      `\\b(?:cap|limit|budget)(?: of)?\\s+${amount}\\s*(?:,|and)?\\s*(?:spent|cost)\\s+${amount}(?![\\w.]|,\\d)`,
      true,
    ],
  ]) {
    const pair = new RegExp(rule, "i").exec(text);
    if (!pair) continue;
    const spent = cents(pair[reversed ? 2 : 1]);
    const cap = cents(pair[reversed ? 1 : 2]);
    return spent === null || cap === null ? null : { cap, spent };
  }
  return null;
}

const initial = (kind) => ({ kind, version: 1, mode: "original", reviewed: false, events: [] });
export const actions = {
  repair: "Try a new version",
  incomplete: "Try a partial reading",
  complete: "Finish the reading",
  review: "Record practice review",
  undo: "Undo practice review",
  duplicate: "Add a late duplicate",
  changed: "Replace a record",
  stale: "Let the evidence expire",
};
export function start(kinds, budget = defaults, signup = "missing") {
  return {
    format: "ln-practice/1",
    code: topicCode(kinds),
    signup: kinds.includes("signup") ? signup : "missing",
    cap: kinds.includes("agent") ? budget.cap : 0,
    spent: kinds.includes("agent") ? budget.spent : 0,
    moves: [],
  };
}

// Independent test fixture for every destination. Step values are recorded
// separately from the expected plan. Each entry is an invented action log.
function records(kind, version, cap, spent, swap) {
  const broken = version === 1;
  const build = "BUILD-" + (11 + version);
  const steps = {
    signup: [
      ["enter", "FORM-1", "ADDRESS-7"],
      ["reply", "FORM-1", true],
      ...(!broken || swap ? [["save", "LIST-1", broken ? "ADDRESS-9" : "ADDRESS-7"]] : []),
    ],
    payment: [
      ["order", "SHOP-1", 8400],
      ["capture", "TEST-1", 8400],
      ...(broken ? [["capture", "TEST-1", 8400, "MAKER-1"]] : []),
      ["ledger", "BOOK-1", 8400, "REVIEW-2"],
    ],
    agent: [
      ["permit", "TASK-1", "ACTION-5"],
      ["execute", "TASK-1", "ACTION-5"],
      ["effect", "TASK-1", "RESULT-1"],
      ["cost", "BUDGET-1", broken ? spent : Math.min(cap, spent)],
    ],
    crm: [
      ["intake", "FORM-1", "LEAD-8"],
      ["create", "SALES-1", "LEAD-8"],
      ["assign", broken ? "TEAM-2" : "TEAM-1", "LEAD-8"],
    ],
    order: [
      ["order", "SHOP-1", 3],
      ["reserve", "STOCK-1", broken ? 2 : 3],
      ["dispatch", "DEPOT-1", 3],
    ],
    refund: [
      ["authorize", "SHOP-1", 8400],
      ["refund", "TEST-1", 8400],
      ["credit", "BOOK-1", broken ? 4800 : 8400],
    ],
    website: [
      ["click", "SITE-1", "BUTTON-1"],
      ["arrive", "SITE-1", broken ? "PAGE-8" : "PAGE-4"],
      ["visible", "SITE-1", true],
    ],
    email: [
      ["queue", "OUTBOX-1", "MAIL-6"],
      ["accept", "SERVER-1", "MAIL-6"],
      ...(broken ? [] : [["receive", "INBOX-1", "MAIL-6"]]),
    ],
    code: [
      ["spec", "SCOPE-1", "TEST-6"],
      ["build", build, "TEST-6"],
      ["verify", build, "TEST-6", broken ? "MAKER-1" : "REVIEW-2"],
    ],
    automation: [
      ["start", "INPUT-1", "JOB-3"],
      ["process", "WORK-1", "JOB-3"],
      ["finish", "RESULT-1", "JOB-3"],
    ],
    handover: [
      ["submit", "JOB-1", build],
      ["review", "JOB-1", build],
      ["accept", "JOB-1", broken ? "BUILD-11" : build, "CLIENT-1"],
    ],
    enterprise: [
      ["request", "SITE-1", build],
      ["first", "SITE-1", build, "REVIEW-1"],
      ["second", "SITE-1", build, broken ? "REVIEW-1" : "REVIEW-2"],
      ["release", "SITE-1", build],
    ],
  }[kind];
  const actors = ["OWNER-1", "MAKER-1", "REVIEW-2", "OPS-1"];
  const entries = steps.map(([step, to, value, by], i) => ({ step, to, value, by: by || actors[i] }));
  if (broken && kind === "automation") [entries[1], entries[2]] = [entries[2], entries[1]];
  return entries;
}

function measure(run, item) {
  const { kind, version, mode } = item;
  const { plan } = example(kind, "clean", exampleTime);
  const build = "BUILD-" + (11 + version);
  const serial = version * 100 + Object.keys(topics).indexOf(kind);
  plan.id = "DRILL-" + serial;
  plan.build = build;
  for (const s of plan.steps) {
    if (s.value === "BUILD-13") s.value = build;
    if (s.to === "BUILD-13") s.to = build;
    if (s.step === "cost") s.value = run.cap;
  }
  const observed = records(kind, version, run.cap, run.spent, run.signup === "different");
  const events = observed.map((step, i) => ({
    ...step,
    subject: plan.subject,
    at: exampleTime - 3900 + i,
    record: "LOG-" + (serial * 10 + i),
    result: "done",
  }));
  const reading = {
    format: "ln-outcome-reading/1",
    scope: "example",
    id: plan.id,
    build,
    kind,
    observer: "AUDIT-8",
    at: exampleTime - 300,
    events,
    complete: true,
  };
  const extend = ["complete", "duplicate", "changed", "stale"].includes(mode);
  // Follow-up evidence extends the previous version. Do not reconstruct an
  // earlier result and lose the original partial reading or its timestamp.
  const readings = extend ? [...item.readings] : [reading];
  if (mode === "incomplete") {
    reading.events = events.slice(0, -1);
    reading.complete = false;
  } else if (mode === "complete") {
    readings.push({ ...reading, at: exampleTime - 150 });
  } else if (mode === "duplicate" || mode === "changed") {
    const fresh = readings.at(-1).events.map((e) => ({ ...e }));
    if (mode === "duplicate") fresh.push({ ...fresh.at(-1), record: "LATE-" + serial, at: exampleTime - 10 });
    else fresh[0].record = "NEW-" + serial;
    readings.push({ ...reading, events: fresh, at: exampleTime - 5 });
  }
  const result = checkOutcome(plan, readings, exampleTime + (mode === "stale" ? plan.maxAge : 0));
  return { plan, readings, result };
}

export function choices(item) {
  if (item.mode === "incomplete") return ["complete"];
  if (item.result.status !== "review") return ["repair", "incomplete"];
  return [item.reviewed ? "undo" : "review", "duplicate", "changed", "stale"];
}
function requireRun(ok) {
  if (!ok) throw Error("Choose a saved practice run created on this page.");
}
export function replay(run) {
  requireRun(
    exact(run, ["format", "code", "signup", "cap", "spent", "moves"]) &&
      run.format === "ln-practice/1" &&
      Array.isArray(run.moves) &&
      run.moves.length <= maxMoves &&
      whole(run.cap, 0, 99999999) &&
      whole(run.spent, 0, 99999999) &&
      ["different", "missing"].includes(run.signup),
  );
  const kinds = decodeTopics(run.code);
  requireRun(
    kinds &&
      (kinds.includes("agent") || (run.cap === 0 && run.spent === 0)) &&
      (kinds.includes("signup") || run.signup === "missing"),
  );
  const items = kinds.map((k) => {
    const item = initial(k);
    return Object.assign(item, measure(run, item));
  });
  for (const move of run.moves) {
    requireRun(Array.isArray(move) && move.length === 2 && whole(move[0], 0, items.length - 1));
    const [position, action] = move;
    const item = items[position];
    requireRun(choices(item).includes(action));
    const prior = item.reviewed;
    if (action === "review" || action === "undo") item.reviewed = action === "review";
    else {
      if (action === "repair" || action === "incomplete") item.version++;
      item.mode = action;
      Object.assign(item, measure(run, item));
      item.reviewed = false;
    }
    item.events.push({
      action,
      version: item.version,
      result: item.result.title,
      withdrawn: prior && !item.reviewed,
    });
  }
  const held = items.filter((i) => i.result.status === "stop").length;
  const open = items.filter((i) => i.result.status === "unknown").length;
  const reviewed = items.filter((i) => i.reviewed).length;
  const verdict = held
    ? "Hold the handover"
    : open
      ? "Evidence incomplete"
      : reviewed < items.length
        ? "Human review needed"
        : "Practice review complete";
  return { items, held, open, reviewed, verdict };
}
export function restore(text) {
  requireRun(typeof text === "string" && text.length < 20000);
  const run = parseFile(text);
  replay(run);
  return run;
}

export function describe(item, step, event) {
  if (!event) return "No record";
  const expected = item.plan.steps[step];
  const { steps, separate } = workflows[item.kind];
  const entry = steps.find(([k]) => k === event.step);
  if (!expected || expected.step !== event.step) {
    if (entry?.[2] === "cents") return entry[1] + " · " + usd(event.value);
    return entry?.[1] || "Extra action";
  }
  if (expected.by !== event.by) return human(event.by);
  if (expected.to !== event.to) return human(event.to);
  const unit = entry[2];
  if (unit === "limit" || unit === "cents") return usd(event.value);
  if (unit === "pass") return event.value ? "Pass" : "Fail";
  const detail = [typeof event.value === "number" ? event.value + " units" : human(event.value)];
  // Keep the decisive destination or independent role visible after a fix.
  // Describe each side using its own record, even when the two now agree.
  if (["assign", "save", "build", "verify", "receive"].includes(event.step))
    detail.push(human(event.to));
  if (separate.some((pair) => pair.includes(step))) detail.push(human(event.by));
  return detail.join(" · ");
}
const human = (s) =>
  s
    .toLowerCase()
    .replace("-", " ")
    .replace(/^./, (c) => c.toUpperCase());
export function comparison(item) {
  const events = item.readings.at(-1).events;
  const steps = workflows[item.kind].steps;
  const lines = [];
  for (let i = 0; i < Math.max(item.plan.steps.length, events.length); i++) {
    const expected = item.plan.steps[i],
      event = events[i];
    let want = expected ? describe(item, i, expected) : "No extra step";
    let got = describe(item, i, event);
    if (expected && event) {
      if (expected.step !== event.step) want = steps[i][1];
      else if (expected.by !== event.by) want = human(expected.by);
      else if (expected.to !== event.to) want = human(expected.to);
      else if (item.result.code === "changed" && i === item.result.step) {
        want = human(item.readings[0].events[i].record);
        got = human(event.record);
      } else if (steps[i][2] === "limit") want = "Up to " + want;
    }
    lines.push({
      title:
        expected && event && expected.step !== event.step
          ? "Step " + (i + 1)
          : steps[i]?.[1] || "Extra record",
      want,
      got,
      key: i === item.result.step,
      original: item.result.code === "changed" && i === item.result.step,
    });
  }
  return lines;
}
export function finding(item) {
  const { result } = item;
  const point = comparison(item).find((line) => line.key);
  if (result.code === "limit")
    return usd(item.readings[0].events[3].value - item.plan.steps[3].value) + " over the limit.";
  if (result.code === "repeated" && result.reopened)
    return "An extra record arrived after the match. Check for a duplicate before trying again.";
  if (result.code === "changed")
    return "A record was replaced. Compare it with the earlier reading before relying on this result.";
  if (result.code === "incomplete")
    return "The observer has only part of the record. Finish the reading before deciding.";
  if (result.code === "stale") return "The time limit passed. Ask for a fresh check.";
  if (result.code === "repeated")
    return item.kind === "payment" ? "The same order shows two charges." : "An action appears twice.";
  if (result.code === "absent")
    return item.kind === "signup"
      ? "The page showed a confirmation. The test address never appeared on the list."
      : "The mail service accepted the test. The message never appeared in the test inbox.";
  if (point) return point.title + " · Expected " + point.want + " · Found " + point.got + ".";
  return topics[item.kind][5];
}
export function handover(run) {
  const { items, held, open, reviewed, verdict } = replay(run);
  const original = replay({ ...run, moves: [] }).items;
  return [
    "LAZYNEXT  /  PRACTICE HANDOVER",
    "Invented records only · No real approval, message, charge or release.",
    "Topics " + run.code + " · Carries no evidence or access.",
    "",
    verdict,
    held + " held · " + open + " unclear · " + reviewed + " practice reviews recorded of " + items.length,
    ...items.flatMap((item, i) => [
      "",
      i + 1 + ". " + topics[item.kind][1] + " · " + topics[item.kind][4],
      "Original · " + finding(original[i]),
      "Version " +
        item.version +
        " · " +
        item.result.title +
        (item.reviewed ? " · Practice review recorded" : ""),
      ...(item.mode === "original" ? [] : [finding(item)]),
      ...comparison(item).map((p) =>
        [p.title, p.original ? "Earlier " + p.want : "Expected " + p.want, "Observed " + p.got].join(" · "),
      ),
      "Next · " + (item.reviewed ? "Keep a copy. Review again if anything changes." : item.result.next),
      ...item.events.map(
        (e) =>
          "  v" +
          e.version +
          " · " +
          actions[e.action] +
          " · " +
          e.result +
          (e.withdrawn ? " · Review withdrawn" : ""),
      ),
    ]),
    "",
    "This exercise cannot verify an actual company account or prove anyone approved a release.",
  ].join("\n");
}
