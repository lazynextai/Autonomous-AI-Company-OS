"use strict";
/**
 * Judge review-stance tests (v1.5.0): `judgeReport(input, { mode })`.
 *
 * The contract these tests pin:
 *
 *   - the six named stances exist, each reports its own identity, and the
 *     registry order is stable (`audit`, `critique`, `craft-floor`, `polish`,
 *     `harden`, `distill`) — the vocabulary the CLI/API/OpenAPI advertise;
 *   - the default stance is byte-identical to the pre-1.5.0 report, so every
 *     existing caller and test keeps its behaviour;
 *   - a stance is a LENS, never a scan: `scan` (score, verdict, clean,
 *     matches, categories) is identical in every stance, as are the craft
 *     floor's machine flags and evidence — only the ORDERING of the checklist
 *     sections and the objection WEIGHTING differ;
 *   - a flagged machine-checkable floor item REFUSEs in every stance, because
 *     the floor is a measurement, not an opinion;
 *   - an unknown stance falls back to the default and says so
 *     (`mode.fallback: true`) instead of throwing.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  judgeReport,
  resolveJudgeMode,
  JUDGE_MODES,
  JUDGE_MODE_IDS,
  formatJudge,
} = require("../src/judge.js");

/** Six copy objections (sev 1-3 mix) — enough to clear every stance's bar. */
const SLOP_TEXT =
  "In today's fast-paced world, we must leverage our robust cutting-edge solution to unlock seamless growth.";

/** Two warn-class copy objections — clears the default/strict stances only. */
const MILD_TEXT = "We need to utilize this in order to ship.";

/** One warn-class objection — the weakest real signal. */
const ONE_TELL = "The bakery opens at six. In order to cool the loaves we prop the door.";

/** A machine-checkable craft-floor violation (gradient text). */
const GRADIENT_HTML =
  '<style>.hero{background-clip:text;-webkit-background-clip:text;color:transparent}</style><h1>Welcome</h1><p>We must leverage this.</p>';

const CLEAN_TEXT =
  "The ferry left at half past seven. Nisha stood at the rail with her coat collar up and watched the harbor lights thin out.";

const MODE_LIST = ["audit", "critique", "craft-floor", "polish", "harden", "distill"];

// ---------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------

test("judge modes: the six named stances are exported in a stable order", () => {
  assert.deepEqual(JUDGE_MODE_IDS, MODE_LIST);
  assert.deepEqual(JUDGE_MODES.map((m) => m.id), MODE_LIST);
  for (const m of JUDGE_MODES) {
    assert.ok(m.name && m.name.length > 0, `${m.id} has a name`);
    assert.ok(m.desc && m.desc.length > 0, `${m.id} has a description`);
  }
  // Descriptions are distinct — each stance is a genuinely different lens.
  assert.equal(new Set(JUDGE_MODES.map((m) => m.desc)).size, MODE_LIST.length);
});

test("judge modes: every stance states which checklist section leads", () => {
  for (const id of MODE_LIST) {
    const r = judgeReport({ text: SLOP_TEXT }, { mode: id });
    assert.equal(r.mode.id, id);
    assert.ok(["fiveQuestionReview", "craftFloor"].includes(r.mode.leads), `${id} names a leading section`);
    assert.equal(r.mode.fallback, false);
    assert.equal(r.mode.requested, id);
  }
});

// ---------------------------------------------------------------------------
// Each mode returns its own identity
// ---------------------------------------------------------------------------

test("judge modes: each stance returns its own identity in the report", () => {
  for (const id of MODE_LIST) {
    const r = judgeReport({ text: SLOP_TEXT }, { mode: id });
    const entry = JUDGE_MODES.find((m) => m.id === id);
    assert.equal(r.mode.id, entry.id);
    assert.equal(r.mode.name, entry.name);
    assert.equal(r.mode.desc, entry.desc);
  }
  // The default stance is not in the six — it is the absence of a lens.
  const d = judgeReport({ text: SLOP_TEXT });
  assert.equal(d.mode.id, "default");
});

// ---------------------------------------------------------------------------
// Default behaviour is unchanged
// ---------------------------------------------------------------------------

test("judge modes: no mode → default stance, byte-identical to explicit default", () => {
  const implicit = JSON.stringify(judgeReport({ text: SLOP_TEXT }));
  const explicit = JSON.stringify(judgeReport({ text: SLOP_TEXT }, { mode: "default" }));
  assert.equal(implicit, explicit, "an omitted mode and an explicit default must be the same report");

  const r = judgeReport({ text: SLOP_TEXT });
  assert.equal(r.mode.id, "default");
  assert.equal(r.mode.fallback, false);
  assert.equal(r.summary.verdict, "REVIEW");
  // Default ordering is the registry order (guide order).
  assert.deepEqual(r.fiveQuestionReview.map((q) => q.id), ["purpose", "audience", "decision", "variety", "defaults"]);
  assert.deepEqual(r.craftFloor.map((f) => f.id), [
    "contrast",
    "alignment",
    "text-hierarchy",
    "spacing",
    "no-fake-data",
    "no-decorative-effects",
  ]);
});

test("judge modes: no options object at all is accepted (back-compat)", () => {
  const r = judgeReport({ text: SLOP_TEXT }, undefined);
  assert.equal(r.mode.id, "default");
  assert.equal(r.summary.verdict, "REVIEW");
});

// ---------------------------------------------------------------------------
// A mode is a lens, never a scan
// ---------------------------------------------------------------------------

test("judge modes: the deterministic evidence set is identical across every mode", () => {
  const base = judgeReport({ text: SLOP_TEXT });
  const baseScan = JSON.stringify(base.scan);
  const baseMatchIds = base.scan.matches.map((m) => m.id).sort();

  for (const id of ["default", ...MODE_LIST]) {
    const r = judgeReport({ text: SLOP_TEXT }, { mode: id });
    assert.equal(JSON.stringify(r.scan), baseScan, `${id}: scan output must be byte-identical`);
    assert.deepEqual(r.scan.matches.map((m) => m.id).sort(), baseMatchIds, `${id}: same match set`);
    assert.equal(r.summary.machineChecked.objections, base.summary.machineChecked.objections, `${id}: same objection count`);
    assert.equal(r.summary.machineChecked.copyTells, base.summary.machineChecked.copyTells);
    assert.equal(r.summary.machineChecked.designTells, base.summary.machineChecked.designTells);
    // The floor's machine verdicts carry the same evidence in every stance.
    const floorById = (rep) => Object.fromEntries(rep.craftFloor.map((f) => [f.id, `${f.machine}|${f.evidence.join(",")}`]));
    assert.deepEqual(floorById(r), floorById(base), `${id}: floor machine flags + evidence must be identical`);
  }
});

test("judge modes: each stance reorders the checklist (only the order differs)", () => {
  const base = judgeReport({ text: SLOP_TEXT });
  const baseIds = base.fiveQuestionReview.map((q) => q.id).sort();
  const seenOrders = new Set();

  for (const id of MODE_LIST) {
    const r = judgeReport({ text: SLOP_TEXT }, { mode: id });
    assert.deepEqual(r.fiveQuestionReview.map((q) => q.id).sort(), baseIds, `${id}: same five questions, reordered`);
    assert.deepEqual(r.craftFloor.map((f) => f.id).sort(), base.craftFloor.map((f) => f.id).sort(), `${id}: same six floor items`);
    seenOrders.add(r.fiveQuestionReview.map((q) => q.id).join(","));
  }
  // The stances are not cosmetic: at least three distinct question orders.
  assert.ok(seenOrders.size >= 3, `expected varied ordering across stances, got ${seenOrders.size}`);
  // audit leads with the floor; critique leads with purpose.
  assert.equal(judgeReport({ text: SLOP_TEXT }, { mode: "audit" }).mode.leads, "craftFloor");
  assert.equal(judgeReport({ text: SLOP_TEXT }, { mode: "critique" }).fiveQuestionReview[0].id, "purpose");
  assert.equal(judgeReport({ text: SLOP_TEXT }, { mode: "audit" }).fiveQuestionReview[0].id, "defaults");
});

// ---------------------------------------------------------------------------
// Verdict weighting
// ---------------------------------------------------------------------------

test("judge modes: weighting changes the verdict at the margins (evidence unchanged)", () => {
  // One warn-class tell: default/audit/harden still reach REVIEW, but the
  // discounting stances (critique, polish, craft-floor, distill) stay PASS.
  const d = judgeReport({ text: ONE_TELL });
  assert.equal(d.summary.verdict, "REVIEW");

  const crit = judgeReport({ text: ONE_TELL }, { mode: "critique" });
  assert.equal(crit.summary.verdict, "PASS");
  assert.equal(crit.summary.machineChecked.objections, d.summary.machineChecked.objections, "the tell is still recorded");
  assert.match(crit.summary.reasons.join(" "), /below the "critique" stance's threshold/);

  const hard = judgeReport({ text: ONE_TELL }, { mode: "harden" });
  assert.equal(hard.summary.verdict, "REVIEW");
  assert.ok(hard.summary.machineChecked.weightedObjections > d.summary.machineChecked.weightedObjections, "harden weighs more");

  // Two warn-class tells clear the default bar but not craft-floor's (3 pts).
  const mildDefault = judgeReport({ text: MILD_TEXT });
  assert.equal(mildDefault.summary.verdict, "REVIEW");
  const mildFloor = judgeReport({ text: MILD_TEXT }, { mode: "craft-floor" });
  assert.equal(mildFloor.summary.verdict, "PASS");
  assert.equal(mildFloor.summary.machineChecked.objections, mildDefault.summary.machineChecked.objections);
});

test("judge modes: a stance can never suppress a floor REFUSE", () => {
  for (const id of ["default", ...MODE_LIST]) {
    const r = judgeReport({ html: GRADIENT_HTML }, { mode: id });
    assert.equal(r.summary.verdict, "REFUSE", `${id}: a flagged floor item must REFUSE`);
    assert.equal(r.craftFloorMet, false);
  }
});

test("judge modes: clean input PASSes in every stance", () => {
  for (const id of ["default", ...MODE_LIST]) {
    const r = judgeReport({ text: CLEAN_TEXT }, { mode: id });
    assert.equal(r.summary.verdict, "PASS", `${id}: clean copy must pass`);
    assert.equal(r.summary.machineChecked.objections, 0);
  }
});

test("judge modes: weighted objections are exposed and severity-weighted", () => {
  const d = judgeReport({ text: SLOP_TEXT });
  const h = judgeReport({ text: SLOP_TEXT }, { mode: "harden" });
  const p = judgeReport({ text: SLOP_TEXT }, { mode: "polish" });
  assert.equal(typeof d.summary.machineChecked.weightedObjections, "number");
  assert.equal(h.summary.machineChecked.weightedObjections, d.summary.machineChecked.weightedObjections * 2);
  assert.ok(p.summary.machineChecked.weightedObjections < d.summary.machineChecked.weightedObjections);
});

// ---------------------------------------------------------------------------
// Unknown mode: documented fallback (never a throw)
// ---------------------------------------------------------------------------

test("judge modes: an unknown mode falls back to default and records the fallback", () => {
  const r = judgeReport({ text: SLOP_TEXT }, { mode: "no-such-mode" });
  assert.equal(r.mode.id, "default");
  assert.equal(r.mode.fallback, true);
  assert.equal(r.mode.requested, "no-such-mode");
  // Same verdict as the default stance — the fallback is real, not cosmetic.
  const d = judgeReport({ text: SLOP_TEXT });
  assert.equal(r.summary.verdict, d.summary.verdict);
  assert.deepEqual(r.fiveQuestionReview.map((q) => q.id), d.fiveQuestionReview.map((q) => q.id));
});

test("judge modes: mode ids are case- and whitespace-insensitive", () => {
  for (const raw of ["  AUDIT ", "Audit", "audit"]) {
    const r = judgeReport({ text: SLOP_TEXT }, { mode: raw });
    assert.equal(r.mode.id, "audit");
    assert.equal(r.mode.requested, "audit");
    assert.equal(r.mode.fallback, false);
  }
});

test("judge modes: blank and nullish mode values resolve to default without a fallback flag", () => {
  for (const raw of [undefined, null]) {
    const r = judgeReport({ text: SLOP_TEXT }, { mode: raw });
    assert.equal(r.mode.id, "default");
    assert.equal(r.mode.fallback, false);
  }
  // A blank string is not a mode name: it falls back, and says so.
  const blank = judgeReport({ text: SLOP_TEXT }, { mode: "   " });
  assert.equal(blank.mode.id, "default");
  assert.equal(blank.mode.fallback, true);
});

test("resolveJudgeMode: returns profile + requested + fallback, never throws", () => {
  assert.equal(resolveJudgeMode("polish").profile.id, "polish");
  assert.equal(resolveJudgeMode("polish").fallback, false);
  assert.equal(resolveJudgeMode("bogus").profile.id, "default");
  assert.equal(resolveJudgeMode("bogus").fallback, true);
  assert.equal(resolveJudgeMode().fallback, false);
});

// ---------------------------------------------------------------------------
// Determinism
// ---------------------------------------------------------------------------

test("judge modes: same input + same mode → byte-identical report", () => {
  for (const id of ["default", ...MODE_LIST]) {
    const a = JSON.stringify(judgeReport({ text: SLOP_TEXT }, { mode: id }));
    const b = JSON.stringify(judgeReport({ text: SLOP_TEXT }, { mode: id }));
    assert.equal(a, b, `${id} must be deterministic`);
  }
});

// ---------------------------------------------------------------------------
// Human-readable render
// ---------------------------------------------------------------------------

test("judge modes: formatJudge states the stance and which section leads", () => {
  const audit = formatJudge(judgeReport({ text: SLOP_TEXT }, { mode: "audit" }));
  assert.match(audit, /Mode: {3}audit \(Audit\) — craft floor leads/);
  // The floor section physically precedes the 5-question review for audit.
  assert.ok(audit.indexOf("CRAFT FLOOR") < audit.indexOf("THE 5-QUESTION REVIEW"), "audit leads with the floor");

  const critique = formatJudge(judgeReport({ text: SLOP_TEXT }, { mode: "critique" }));
  assert.match(critique, /Mode: {3}critique \(Critique\) — the 5-question review leads/);
  assert.ok(
    critique.indexOf("THE 5-QUESTION REVIEW") < critique.indexOf("CRAFT FLOOR"),
    "critique leads with the questions"
  );
});

test("judge modes: the rendered report names an unknown-mode fallback", () => {
  const text = formatJudge(judgeReport({ text: SLOP_TEXT }, { mode: "wat" }));
  assert.match(text, /unknown mode "wat", fell back to default/);
});
