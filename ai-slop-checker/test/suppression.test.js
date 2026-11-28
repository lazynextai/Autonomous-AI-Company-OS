"use strict";
/**
 * Suppression directives — the v1.5.0 feature, pinned.
 *
 * The contract has four parts and each one is load-bearing:
 *   1. A suppressed finding is NEVER dropped. It stays in `matches` with
 *      `suppressed: true` and its reason, and only the score ignores it. A
 *      silently muted finding would be worse than no suppression at all: the
 *      report would look clean and the reader would never know a decision had
 *      been made on their behalf.
 *   2. A directive with no reason suppresses nothing. The reason IS the audit
 *      trail.
 *   3. A directive written inside a comment (CSS or HTML) must not leak the
 *      comment terminator into the recorded reason.
 *   4. A directive is metadata, not prose. Its own text frequently contains the
 *      word it suppresses, so it must not fire that rule on its own line and
 *      mint a phantom unsuppressed hit. Both defects (3) and (4) were found live
 *      on marketing/public/accessibility.html.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { scanText } = require("../src/scanner.js");

/** Text that reliably fires several rules. */
const SLOPPY = "In today's fast-paced world we delve into a seamless, robust experience.";

const live = (report) => (report.matches || []).filter((m) => !m.suppressed);
const suppressed = (report) => (report.matches || []).filter((m) => m.suppressed);
const ids = (list) => list.map((m) => m.id);

test("baseline: the control text fires rules and scores above zero", () => {
  const r = scanText(SLOPPY);
  assert.ok(r.matches.length >= 4, "control should fire several rules");
  assert.ok(r.score > 0);
  assert.equal(suppressed(r).length, 0);
});

test("a wildcard directive with a reason suppresses everything and scores zero", () => {
  const text = `slop-ignore-next-line: * — this whole block is a quoted example from a published guide\n${SLOPPY}`;
  const r = scanText(text);

  assert.ok(suppressed(r).length >= 4, "every finding stays present, flagged suppressed");
  assert.equal(live(r).length, 0);
  assert.equal(r.score, 0);
  assert.match(suppressed(r)[0].suppressionReason, /quoted example/);
});

test("a directive naming one rule suppresses only that rule", () => {
  const target = scanText(SLOPPY).matches[0].id;
  const text = `slop-ignore-next-line: ${target} — quoting a published example\n${SLOPPY}`;
  const r = scanText(text);

  assert.ok(!ids(live(r)).includes(target), `${target} must not count as a live hit`);
  assert.ok(ids(suppressed(r)).includes(target), `${target} must still be reported`);
  assert.ok(live(r).length > 0, "the other rules must survive");
  assert.ok(r.score > 0);
});

test("a directive cannot fire the rule it names (no phantom hit)", () => {
  // Regression: the reason contains "delve", so a naive scan minted a second,
  // UNSUPPRESSED w-delve hit on the directive's own line and the score never
  // dropped as far as the suppression promised.
  const text = `slop-ignore-next-line: * — every mention of delve on this line is a quotation\n${SLOPPY}`;
  const r = scanText(text);

  assert.equal(live(r).length, 0, "a fully suppressed report has no live hits");
  assert.equal(r.score, 0);
});

test("a directive without a reason suppresses nothing and is reported invalid", () => {
  const target = scanText(SLOPPY).matches[0].id;
  const text = `slop-ignore-next-line: ${target}\n${SLOPPY}`;
  const r = scanText(text);

  assert.equal(suppressed(r).length, 0, "no reason, no suppression");
  assert.ok(ids(live(r)).includes(target), "the hit must still count");
  assert.ok(r.score > 0);
  assert.ok(
    (r.suppressions.invalid || []).length > 0,
    "the unreasoned directive must be surfaced as invalid, not silently accepted",
  );
});

test("a two-character reason is below the floor and suppresses nothing", () => {
  const target = scanText(SLOPPY).matches[0].id;
  const text = `slop-ignore-next-line: ${target} — ok\n${SLOPPY}`;
  const r = scanText(text);

  assert.equal(suppressed(r).length, 0);
  assert.ok((r.suppressions.invalid || []).length > 0);
});

test("a CSS-comment directive records a clean reason, not the comment terminator", () => {
  // Regression: this exact shape shipped on marketing/public/accessibility.html
  // and recorded a trailing comment terminator as part of the audit reason.
  const text =
    `<style>\n/* slop-ignore-next-line: * — underline is the link affordance, not emphasis */\n${SLOPPY}\n</style>`;
  const r = scanText(text);
  const sup = suppressed(r);

  assert.ok(sup.length > 0, "the CSS-comment directive must apply");
  assert.equal(
    sup[0].suppressionReason,
    "underline is the link affordance, not emphasis",
    "the comment terminator is container syntax, not part of the reason",
  );
});

test("suppression can be disabled entirely", () => {
  const target = scanText(SLOPPY).matches[0].id;
  const text = `slop-ignore-next-line: ${target} — quoting a published example\n${SLOPPY}`;
  const off = scanText(text, { suppress: false });

  assert.equal(suppressed(off).length, 0);
  assert.ok(ids(live(off)).includes(target), "with suppression off the hit counts again");
  assert.ok(off.score > 0);
});
