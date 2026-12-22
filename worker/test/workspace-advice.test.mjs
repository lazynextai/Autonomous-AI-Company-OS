import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decisionCard,
  discrepancy,
  jobAdvice,
  observe,
  participantAdvice,
  priorities,
  suggestion,
} from "../../workspace/public/decisions.js";

const sample = {
  space: "A",
  id: "j1",
  kind: "signup",
  practice: true,
  revision: 3,
  stage: "work",
  title: "Check the repair",
  minutes: 10,
  cents: 0,
  due: "2027-04-22",
  updated: 1,
  items: [],
};
const state = (jobs) => ({
  space: "A",
  data: { account: { role: "owner" }, jobs },
  filter: "all",
  observations: new Map(),
});
test("next choice prioritizes the current company, revision, evidence, deadlines and review stages", () => {
  const job = { ...sample, stage: "approved" };
  const jobs = [
    job,
    { ...sample, stage: "cancelled", id: "off" },
    { ...sample, space: "B", id: "elsewhere", due: "2026-01-01" },
    { ...sample, id: "due", due: "2027-04-20" },
    { ...sample, id: "final", stage: "accepted", kind: "document" },
    { ...sample, id: "late", due: "2027-04-18" },
  ];
  const s = state(jobs);
  const list = () => priorities(jobs, "A", s.observations, "2027-04-20", 100).map((e) => e.j.id);
  assert.deepEqual(list(), ["late", "due", "j1"]);
  observe(s, { ...job, proof: { expires: 101 }, checkReady: true });
  assert.deepEqual(list(), ["late", "due", "j1"]);
  observe(s, { ...job, proof: { expires: 100 } });
  assert.deepEqual(list(), ["j1", "late", "due"]);
  job.revision++;
  assert.deepEqual(list(), ["late", "due", "j1"]);
  observe(s, { ...job, blocked: true });
  assert.deepEqual(list(), ["j1", "late", "due"]);
  s.focusJob = "late";
  assert.match(suggestion(s).value, /Next decision/);
  s.filter = "review";
  assert.equal(suggestion(s), null);
  s.filter = "all";
  s.data.account.archived = true;
  assert.equal(suggestion(s), null);
});

test("review, work, acceptance and on-hold guidance use only information in the recipient's view", () => {
  const held = {
    ...sample,
    blocked: true,
    proof: { expires: 300, checks: [{ width: 390, result: "missing_receipt" }] },
  };
  assert.equal(jobAdvice(held, 200).warning, true);
  assert.match(discrepancy(held), /missing/);
  assert.doesNotMatch(decisionCard(held, { enabled: true }, "client").value, /390|missing|AI|draft/);
  assert.equal(participantAdvice({ waiting: true }, "reviewer"), null);
  assert.equal(participantAdvice({ stage: "shared" }, "client"), null);
  assert.equal(participantAdvice({ stage: "shared", handover: {} }, "client").target, "handover");
  assert.equal(
    participantAdvice({ stage: "shared", handover: { check: { expires: 100 } } }, "client", 100).warning,
    true,
  );
  assert.equal(participantAdvice({ stage: "review" }, "reviewer").target, "submitted");
  assert.equal(participantAdvice({ ...sample, feedback: "A correction" }, "maker").target, "draft");
  for (const [result, words] of [
    ["recipient_mismatch", /differs/],
    ["record_reused", /merged/],
    ["retry_conflict", /reused/],
    ["receipt_changed", /changed/],
    ["duplicate", /more than one/],
    ["misrouted", /routing/],
  ]) {
    held.proof.checks[0].result = result;
    assert.match(discrepancy(held), words);
  }
  held.proof.setCheck = { state: "incomplete" };
  assert.match(discrepancy(held), /could not be confirmed/);
  held.release = "r2";
  assert.match(discrepancy(held), /version differs/);
  assert.match(decisionCard(held, { enabled: true }).value, /Suggested correction/);
});
test("one step at a time never authorizes, shares or resolves a job", () => {
  const j = {
    ...sample,
    practice: false,
    items: [{ role: "owner", label: "<em>Check</em> & compare" }],
  };
  assert.equal(jobAdvice(j).target, "task");
  const html = decisionCard(j, { enabled: true }).value;
  assert.match(html, /&lt;em&gt;Check/);
  assert.doesNotMatch(html, /<em>|data-do="(?:share|submit|approve|accept)"/);
  assert.equal(jobAdvice({ ...j, balance: { minutes: 0, cents: 0 } }).target, "limits");
  assert.equal(jobAdvice({ ...j, stage: "review" }).target, "access");
  assert.equal(jobAdvice({ ...j, stage: "review", closed: true }).target, "history");
  j.items[0].result = "done";
  assert.equal(jobAdvice(j).target, "draft");
  j.work = {
    text: "A sufficiently detailed description of the work",
    sources: "Evidence A",
    limits: "Limits B",
  };
  assert.equal(jobAdvice(j).target, "submission");
  assert.equal(jobAdvice({ ...j, closed: true }).target, "draft");
  assert.equal(jobAdvice({ ...j, findings: ["warning"] }).warning, true);
  assert.equal(
    jobAdvice({ ...j, practice: true, checkReady: true, proof: { expires: 100 } }, 100).warning,
    true,
  );
});
