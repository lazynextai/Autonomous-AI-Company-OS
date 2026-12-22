import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  topics,
  topicCode,
  decodeTopics,
  suggestTopics,
  practiceRequest,
  practiceTasks,
} from "../public/goals.js";
import {
  start,
  replay,
  restore,
  comparison,
  handover,
  cents,
  choices,
  finding,
  goalBudget,
  maxMoves,
} from "../public/rehearsal.js";
import { checkOutcome } from "../public/outcome-engine.js";
import { exampleTime } from "../public/outcome-examples.js";

test("practice starts with one document and keeps a readable guide until it is ready", () => {
  const page = readFileSync(new URL("../public/practice.html", import.meta.url), "utf8");
  assert.doesNotMatch(page, /<script[^>]*\bsrc=|rel="stylesheet"|<base\b|@import\b/i);
  assert.match(page, /content="connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'"/);
  const scripts = [...page.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.doesNotMatch(scripts[0][1], /^\s*(?:import|export)\b|\bimport\s*\(/m);
  assert.match(page, /<section [^>]*id="startup" aria-labelledby="startup-title">/);
  assert.match(page, /<a class="more" href="\/sample">Read the sample handover<\/a>/);
});

const kinds = Object.keys(topics);
const act = (run, ...actions) => {
  run.moves.push(...actions.map((a) => [0, a]));
  return replay(run).items[0];
};

test("topic codes round-trip every combination and carry only the declared subjects", () => {
  assert.equal(kinds.length, 12);
  assert.deepEqual(
    readFileSync(new URL("../public/goals.js", import.meta.url)),
    readFileSync(new URL("../../workspace/public/goals.js", import.meta.url)),
  );
  for (let i = 1; i < 1 << kinds.length; i++) {
    const group = kinds.filter((k, j) => i & (1 << j));
    const code = topicCode(group);
    assert.ok(code.length <= 39);
    assert.deepEqual(decodeTopics(code), group);
    const brief = practiceRequest(code);
    assert.equal(brief.kind, code === "LAB-SU" ? "signup" : "document");
    assert.ok(brief.title.length <= 110);
    const tasks = practiceTasks(brief.request);
    assert.ok(tasks.length <= 10 && tasks.every((t) => t.label.length <= 230 && t.role === "owner"));
    for (const name of group) assert.ok(tasks.some((t) => t.label.includes(topics[name][3])));
  }
  for (const value of [
    "LAB",
    "LAB-XX",
    "LAB-SU-SU",
    "LAB-SU\n",
    "LAB-AI-email",
    "LAB-SU/NAME",
    "LAB-aa",
    false,
    10,
  ]) {
    assert.equal(decodeTopics(value), null);
    assert.equal(practiceRequest(value), null);
  }
  assert.equal(practiceTasks("Discuss the work\nLAB-SU"), null);
  assert.throws(() => topicCode(["__proto__"]));
});

test("suggestions are local, ordered and limited to a known vocabulary", () => {
  assert.deepEqual(suggestTopics("Newsletter, a website button, a newsletter and a hand-off"), [
    "signup",
    "website",
    "handover",
  ]);
  assert.deepEqual(suggestTopics("Steps out of order"), ["automation"]);
  assert.deepEqual(suggestTopics("Steps out of order for inventory"), ["automation", "order"]);
  assert.deepEqual(suggestTopics("Overspent with a card charged twice"), ["agent", "payment"]);
  assert.deepEqual(suggestTopics("Write me a novel"), []);
  assert.deepEqual(suggestTopics("Lead the team to inspect the sales pipeline"), ["crm"]);
  assert.deepEqual(suggestTopics("The build pipeline and the sales pipeline"), ["automation", "crm"]);
  assert.deepEqual(suggestTopics("The parcel shipped, their card was debited and the mail is missing"), [
    "order",
    "payment",
    "email",
  ]);
  assert.deepEqual(suggestTopics("Order a bottle cap"), []);
  for (const s of [
    "abc@host.example",
    "https://example.org",
    "www.example.org",
    "a".repeat(321),
    "12345678",
    "<tag>",
  ])
    assert.equal(suggestTopics(s), null);
  assert.deepEqual(goalBudget("an agent spent $11.25 against a $10.20 limit"), { cap: 1020, spent: 1125 });
  assert.deepEqual(goalBudget("budget $0, spent $0.02"), { cap: 0, spent: 2 });
  assert.deepEqual(goalBudget("cost $12 and cap of $0.05"), { cap: 5, spent: 1200 });
  for (const s of [
    "cost $0 cap $1.234",
    "spent $1 cap $3k",
    "spent $0 cap $1,000",
    "$5.55 and $6",
    "-$1 vs $0 cap",
    "$1.00 vs $3 cap plus $2",
  ])
    assert.equal(goalBudget(s), null);
  for (const s of ["-.1", "12e4", "1.", "0.001", "1000000", "05.2", "-20", "NaN", "Infinity"])
    assert.equal(cents(s), null);
  assert.equal(cents("999999.99"), 99999999);
});

test("describe joining in ordinary language without mistaking objects and sort instructions for tasks", () => {
  for (const sample of [
    "I signed up but the list is empty",
    "She is registering again",
    "Both registrations went missing",
    "They are signing up for updates",
  ])
    assert.deepEqual(suggestTopics(sample), ["signup"]);
  for (const sample of [
    "Find a cap for this bottle",
    "Sort in descending order",
    "Check the cash register",
    "In order to begin, open the box",
    "Register a domain",
  ])
    assert.deepEqual(suggestTopics(sample), []);
  assert.deepEqual(suggestTopics("Show orders in alphabetical order"), ["order"]);
  assert.deepEqual(suggestTopics("Steps out of order. Check the shop order"), ["automation", "order"]);
  assert.deepEqual(suggestTopics("The baseball cap order went over our spending cap"), ["order", "agent"]);
  assert.deepEqual(suggestTopics("We signed up. Spent $7 against a $5 cap"), ["signup", "agent"]);
  assert.deepEqual(suggestTopics("The wrong email address was saved by the signup form"), ["signup"]);
  assert.deepEqual(suggestTopics("Signup used my email address but the welcome email never arrived"), [
    "signup",
    "email",
  ]);
  assert.deepEqual(suggestTopics("Check the email address"), ["email"]);
});

test("each rehearsal compares independent fixtures, retains earlier readings and withdraws stale reviews", () => {
  for (const kind of kinds) {
    const run = start([kind]);
    const first = act(run);
    assert.equal(first.result.status, "stop", kind);
    assert.equal(first.reviewed, false);
    assert.ok(!choices(first).includes("review"));
    assert.ok(comparison(first).some((e) => e.key));
    assert.deepEqual(checkOutcome(first.plan, first.readings, exampleTime), first.result);
    const partial = act(run, "incomplete");
    assert.equal(partial.result.code, "incomplete");
    const approved = act(run, "complete", "review");
    assert.ok(approved.reviewed);
    assert.equal(approved.version, 2);
    assert.deepEqual(approved.readings[0], partial.readings[0]);
    assert.equal(approved.readings.length, 2);
    for (const [step, reason] of [
      ["duplicate", "repeated"],
      ["changed", "changed"],
      ["stale", "stale"],
    ]) {
      const late = structuredClone(run);
      const reopened = act(late, step);
      assert.deepEqual(reopened.readings.slice(0, 2), approved.readings);
      assert.equal(reopened.result.code, reason);
      assert.equal(reopened.reviewed, false);
      assert.equal(reopened.events.at(-1).withdrawn, true);
      assert.equal(replay(late).reviewed, 0);
      assert.match(handover(late), /Review withdrawn/);
      assert.equal(handover(restore(JSON.stringify(late))), handover(late));
      if (step === "changed") assert.ok(comparison(reopened).some((c) => c.original && c.want !== c.got));
      const fixed = act(late, "repair");
      assert.equal(fixed.version, 3);
      assert.equal(fixed.result.status, "review");
      assert.equal(fixed.reviewed, false);
    }
    assert.equal(act(run, "undo").reviewed, false);
    assert.equal(replay(run).verdict, "Human review needed");
  }
});

test("a corrected check still shows the destination, version and role that made it valid", () => {
  for (const [kind, rows] of [
    ["crm", [[2, "Lead 8 · Team 1"]]],
    ["signup", [[2, "Address 7 · List 1"]]],
    ["code", [[1, "Test 6 · Build 13 · Maker 1"], [2, "Test 6 · Build 13 · Review 2"]]],
    ["enterprise", [[1, "Build 13 · Review 1"], [2, "Build 13 · Review 2"]]],
  ]) {
    const run = start([kind]);
    const original = act(run);
    const fixed = act(run, "repair", "review");
    const text = handover(restore(JSON.stringify(run)));
    for (const [index, value] of rows) {
      const row = comparison(fixed)[index];
      assert.equal(row.want, value, kind);
      assert.equal(row.got, value, kind);
      assert.ok(text.includes("Expected " + value + " · Observed " + value));
    }
    assert.ok(text.includes("Original · " + finding(original)));
    assert.equal(handover(start([kind])).split(finding(original)).length, 2);
  }
  const payment = act(start(["payment"]));
  assert.equal(comparison(payment)[2].got, "Test amount captured · $84.00");
  const replaced = act(start(["code"]), "repair", "review", "changed");
  const changed = comparison(replaced).find((c) => c.original);
  assert.ok(changed.want.startsWith("Log ") && changed.got.startsWith("New "));
});

test("one open item prevents handover even after other tasks are reviewed", () => {
  const run = start(kinds);
  assert.equal(replay(run).held, 12);
  for (let i = 0; i < kinds.length; i++) {
    assert.equal(replay(run).verdict, "Hold the handover");
    run.moves.push([i, "repair"], [i, "review"]);
  }
  assert.equal(replay(run).verdict, "Practice review complete");
  run.moves.push([11, "stale"]);
  const result = replay(run);
  assert.equal(result.reviewed, 11);
  assert.equal(result.verdict, "Evidence incomplete");
  assert.match(handover(run), /No real approval/);
  assert.equal(act(start(["signup"], undefined, "different")).result.code, "value");
  const check = (cap, spent) => act(start(["agent"], { cap, spent }));
  assert.equal(check(3, 3).result.code, "match");
  assert.equal(check(0, 0).result.code, "match");
  assert.equal(finding(check(9, 10)), "$0.01 over the limit.");
});

test("only a bounded, replayable sequence can restore. No verdict, secret, or raw brief is accepted", () => {
  const run = start(["website"]);
  for (const delta of [
    { format: "unsupported" },
    { code: "LAB-XX" },
    { code: "LAB-WB-WB" },
    { text: "Private text" },
    { verdict: "Reviewed" },
    { reviewed: true },
    { cap: 1 },
    { signup: "different" },
    { moves: [[0, "review"]] },
    { moves: [[1, "repair"]] },
    { moves: [["0", "repair"]] },
    { moves: [[0, "finish"]] },
    {
      moves: [
        [0, "repair"],
        [0, "undo"],
      ],
    },
    {
      moves: [
        [0, "repair"],
        [0, "review"],
        [0, "review"],
      ],
    },
    { moves: Array(maxMoves + 1).fill([0, "repair"]) },
  ])
    assert.throws(() => restore(JSON.stringify({ ...run, ...delta })));
  assert.throws(() => restore(JSON.stringify(run).replace("{", '{"cap":0,')));
  assert.throws(() => restore(" ".repeat(20000) + JSON.stringify(run)));
  assert.deepEqual(Object.keys(run).sort(), ["cap", "code", "format", "moves", "signup", "spent"]);
});
