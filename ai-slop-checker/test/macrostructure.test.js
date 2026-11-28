"use strict";
/**
 * Macrostructure detection tests (v1.5.0): a rendered snapshot is classified
 * by the page SHAPE it resembles, from structure only.
 *
 * The contract these tests pin:
 *
 *   - every recognised shape is exported (listMacrostructures / MACRO_IDS),
 *     and the set covers the vocabulary the CHANGELOG claims;
 *   - a hand-crafted snapshot of each shape reads as that shape;
 *   - an empty / structureless snapshot returns `unknown` instead of guessing;
 *   - the reading is DESCRIPTIVE EVIDENCE — it never adds a point, never
 *     emits a match, and never changes the score, verdict or clean flag;
 *   - the same snapshot always yields the same shape, confidence and signals.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  scanRender,
  classifyMacrostructure,
  listMacrostructures,
  MACROSTRUCTURES,
  MACRO_IDS,
} = require("../src/render-checks.js");

// ---------------------------------------------------------------------------
// Snapshot helpers — tiny, explicit, hand-built. No browser, no fixtures.
// ---------------------------------------------------------------------------

function el(over = {}) {
  return {
    tag: "div",
    role: null,
    text: "",
    classes: [],
    parents: [],
    style: {
      fontSizePx: 16,
      fontWeight: 400,
      lineHeightPx: 24,
      color: "#111111",
      backgroundColor: "#ffffff",
      backgroundImage: null,
      backgroundClip: null,
      position: "static",
      topPx: null,
      bottomPx: null,
      rect: { x: 0, y: 0, w: 400, h: 24, viewportY: 0 },
      animation: null,
      display: "block",
      visibility: "visible",
      opacity: 1,
      textTransform: null,
      letterSpacingEm: null,
      ...(over.style || {}),
    },
    ...over,
  };
}

const at = (x, y, w, h) => ({ rect: { x, y, w, h, viewportY: y } });
const SNAP = (elements) => ({ viewport: { width: 1280, height: 800 }, elements });

/** A regular 3x3 grid of equal cards under one container. */
function bentoSnapshot() {
  const cards = [];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      cards.push(
        el({
          classes: ["card"],
          text: `Tile ${row * 3 + col}`,
          parents: [0],
          style: at(col * 400 + 20, row * 260 + 20, 360, 220),
        })
      );
    }
  }
  return SNAP([el({ tag: "main", style: at(0, 0, 1280, 800) }), ...cards]);
}

/** A hero plus a row of four large figures on one band. */
function statSnapshot() {
  return SNAP([
    el({ tag: "section", style: at(0, 0, 1280, 320) }),
    el({ tag: "h1", role: "heading", text: "Numbers that matter", parents: [0], style: { ...at(40, 20, 600, 60), fontSizePx: 40 } }),
    el({ text: "98%", parents: [0], style: { ...at(40, 140, 200, 70), fontSizePx: 56 } }),
    el({ text: "24/7", parents: [0], style: { ...at(300, 140, 200, 70), fontSizePx: 56 } }),
    el({ text: "10k+", parents: [0], style: { ...at(560, 140, 200, 70), fontSizePx: 56 } }),
    el({ text: "4.9x", parents: [0], style: { ...at(820, 140, 200, 70), fontSizePx: 56 } }),
  ]);
}

/** A prose document: one heading and twelve sustained paragraphs. */
function documentSnapshot() {
  const elements = [
    el({ tag: "h1", role: "heading", text: "Field notes from the harbor", style: { ...at(80, 0, 800, 44), fontSizePx: 34 } }),
  ];
  const sentence =
    "The ferry left at half past seven and the harbor lights thinned out one by one while the crew counted crates on the quay. ";
  for (let i = 0; i < 12; i++) {
    elements.push(el({ tag: "p", text: sentence.repeat(3), style: at(80, 60 + i * 70, 800, 60) }));
  }
  return SNAP(elements);
}

/** An application shell: narrow navigation rail beside a wide work area. */
function workbenchSnapshot() {
  return SNAP([
    el({ tag: "nav", role: "navigation", text: "Home Reports Settings", style: at(0, 0, 240, 760) }),
    el({ tag: "main", text: "Working area", style: at(240, 0, 1020, 760) }),
    el({ tag: "input", role: "textbox", style: at(260, 20, 300, 32) }),
    el({ tag: "button", text: "Save", style: at(570, 20, 80, 32) }),
    el({ tag: "button", text: "Filter", style: at(660, 20, 80, 32) }),
    el({ tag: "button", text: "Export", style: at(750, 20, 80, 32) }),
    el({ tag: "input", role: "textbox", style: at(260, 70, 300, 32) }),
    el({ tag: "input", role: "textbox", style: at(260, 120, 300, 32) }),
    el({ tag: "select", role: "combobox", style: at(260, 170, 300, 32) }),
    el({ tag: "button", text: "Add", style: at(570, 170, 80, 32) }),
    el({ tag: "button", text: "Remove", style: at(660, 170, 80, 32) }),
    el({ tag: "p", text: "Records load from the server.", style: at(260, 230, 500, 24) }),
  ]);
}

/** Two equal columns carrying a statement and its evidence. */
function splitSnapshot() {
  return SNAP([
    el({ text: "Statement beside evidence", style: at(40, 0, 580, 600) }),
    el({ text: "Evidence beside statement", style: at(660, 0, 580, 600) }),
    el({ tag: "h2", role: "heading", text: "The claim", style: { ...at(60, 40, 400, 40), fontSizePx: 32 } }),
    el({ tag: "p", text: "A paragraph of supporting copy for the claim.", style: at(60, 100, 500, 60) }),
    el({ tag: "img", role: "img", style: at(680, 40, 520, 300) }),
  ]);
}

// ---------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------

test("macrostructure: every recognised shape is exported with a name and description", () => {
  const expected = [
    "bento-grid",
    "stat-led",
    "manifesto",
    "long-document",
    "letter",
    "catalogue",
    "index-first",
    "split-studio",
    "feature-stack",
    "quote-led",
    "workbench",
    "conversational-faq",
    "marquee-hero",
    "narrative-workflow",
  ];
  assert.deepEqual(MACRO_IDS, expected);
  const listed = listMacrostructures();
  assert.deepEqual(listed.map((m) => m.id), expected);
  for (const m of listed) {
    assert.ok(m.name && m.name.length > 0, `${m.id} name`);
    assert.ok(m.desc && m.desc.length > 0, `${m.id} description`);
  }
  // Descriptions are our own prose, and each describes a different shape.
  assert.equal(new Set(listed.map((m) => m.desc)).size, expected.length);
  assert.equal(MACROSTRUCTURES.length, expected.length);
});

// ---------------------------------------------------------------------------
// Each hand-crafted shape reads as itself
// ---------------------------------------------------------------------------

test("macrostructure: a regular 3x3 equal-card grid reads as bento-grid", () => {
  const r = classifyMacrostructure(bentoSnapshot().elements, { width: 1280, height: 800 });
  assert.equal(r.shape, "bento-grid");
  assert.ok(r.confidence >= 0.5, "confidence clears the reporting floor");
  assert.ok(r.signals.some((s) => /9 cards in a 3-column . 3-row grid/.test(s)), `grid signal: ${r.signals}`);
});

test("macrostructure: a stat row reads as stat-led", () => {
  const r = classifyMacrostructure(statSnapshot().elements, { width: 1280, height: 800 });
  assert.equal(r.shape, "stat-led");
  assert.ok(r.signals.some((s) => /large figures share one horizontal band/.test(s)), `stat signal: ${r.signals}`);
});

test("macrostructure: a prose document reads as long-document", () => {
  const r = classifyMacrostructure(documentSnapshot().elements, { width: 1280, height: 800 });
  assert.equal(r.shape, "long-document");
  assert.ok(r.signals.some((s) => /word\(s\) of prose across/.test(s)), `prose signal: ${r.signals}`);
});

test("macrostructure: a two-column app shell reads as split-studio or workbench", () => {
  const split = classifyMacrostructure(splitSnapshot().elements, { width: 1280, height: 800 });
  assert.ok(["split-studio", "workbench"].includes(split.shape), `two equal columns → ${split.shape}`);

  const shell = classifyMacrostructure(workbenchSnapshot().elements, { width: 1280, height: 800 });
  assert.equal(shell.shape, "workbench", "a narrow rail beside a wide work area is a workbench");
  assert.ok(shell.signals.some((s) => /rail beside/.test(s)), `rail signal: ${shell.signals}`);
});

test("macrostructure: every recognised shape is reachable from a hand-built snapshot", () => {
  // The registry is only honest if each listed shape can actually be produced.
  // Each case below is a minimal snapshot carrying that shape's structural
  // precondition and nothing else's.
  const cases = {
    "bento-grid": bentoSnapshot().elements,
    "stat-led": statSnapshot().elements,
    "long-document": documentSnapshot().elements,
    workbench: workbenchSnapshot().elements,
    "split-studio": splitSnapshot().elements,
    manifesto: [
      el({ tag: "h1", role: "heading", text: "Make the thing.", style: { ...at(80, 40, 900, 70), fontSizePx: 64 } }),
      el({ tag: "h2", role: "heading", text: "Ship the thing.", style: { ...at(80, 140, 900, 70), fontSizePx: 56 } }),
      el({ tag: "p", text: "Everything else is noise.", style: at(80, 240, 600, 30) }),
    ],
    letter: [
      el({ tag: "p", text: "Dear Priya,", style: at(80, 0, 600, 24) }),
      el({ tag: "p", text: "Thank you for the notes on the harbor survey and for sending the tide tables along with them.", style: at(80, 40, 700, 60) }),
      el({ tag: "p", text: "We walked the eastern quay twice and the second pass found the drain you described.", style: at(80, 110, 700, 60) }),
      el({ tag: "p", text: "Sincerely,", style: at(80, 180, 300, 24) }),
      el({ tag: "p", text: "Marta", style: at(80, 214, 300, 24) }),
      el({ tag: "p", text: "Harbor survey office", style: at(80, 248, 300, 24) }),
    ],
    catalogue: (() => {
      const out = [el({ tag: "main", style: at(0, 0, 1280, 800) })];
      for (let i = 0; i < 12; i++) {
        out.push(el({ tag: "article", classes: ["card"], text: `Item ${i + 1} barely described`, parents: [0], style: at((i % 4) * 320 + 10, Math.floor(i / 4) * 260 + 10, 300, 240) }));
      }
      for (let i = 0; i < 8; i++) out.push(el({ tag: "img", role: "img", style: at((i % 4) * 320 + 20, Math.floor(i / 4) * 260 + 20, 280, 140) }));
      return out;
    })(),
    "index-first": (() => {
      const out = [el({ tag: "h1", role: "heading", text: "Directory", style: at(40, 0, 400, 44) })];
      for (let i = 0; i < 18; i++) out.push(el({ tag: "a", text: `Reference page ${i}`, style: at(40 + (i % 3) * 300, 60 + Math.floor(i / 3) * 30, 260, 24) }));
      return out;
    })(),
    "feature-stack": (() => {
      const out = [];
      for (let i = 0; i < 4; i++) {
        out.push(el({ tag: "section", role: "region", style: at(0, i * 200, 1280, 190) }));
        out.push(el({ tag: "h2", role: "heading", text: `Feature ${i} name`, parents: [i * 3], style: { ...at(60, i * 200 + 20, 600, 36), fontSizePx: 28 } }));
        out.push(el({ tag: "p", text: `A sentence or two explaining what feature number ${i} does and why the reader might care about it today.`, parents: [i * 3], style: at(60, i * 200 + 70, 700, 80) }));
        out.push(el({ tag: "p", text: `A second paragraph with a concrete detail about how feature ${i} behaves in practice at scale.`, parents: [i * 3], style: at(60, i * 200 + 120, 700, 60) }));
      }
      return out;
    })(),
    "quote-led": [
      el({ tag: "blockquote", text: "The survey found the drain because someone walked the quay twice, not because the model was clever.", style: at(80, 20, 900, 120) }),
      el({ tag: "p", text: "Marta said this in March, three weeks before the flood plain report went out to the council.", style: at(80, 160, 800, 60) }),
      el({ tag: "p", text: "The report itself is forty pages and mostly tables, which is why the quote travelled further than the document.", style: at(80, 230, 800, 60) }),
    ],
    "conversational-faq": (() => {
      const out = [];
      for (let i = 0; i < 5; i++) {
        out.push(el({ tag: "h2", role: "heading", text: `How do I handle case ${i}?`, style: at(60, i * 120, 700, 32) }));
        out.push(el({ tag: "p", text: `Open the settings panel and choose the option labelled ${i}, then save and reload the page.`, style: at(60, i * 120 + 40, 700, 60) }));
      }
      return out;
    })(),
    "marquee-hero": [
      el({ tag: "marquee", text: "Ship faster. Move faster. Win.", style: at(0, 0, 1280, 80) }),
      el({ tag: "h1", role: "heading", text: "Speed", style: { ...at(100, 100, 900, 90), fontSizePx: 72 } }),
      el({ tag: "p", text: "Everything you need to move.", style: at(100, 200, 700, 30) }),
    ],
    "narrative-workflow": [
      el({ tag: "h2", role: "heading", text: "Three steps to publish", style: at(60, 0, 600, 32) }),
      el({ tag: "ol", style: at(60, 50, 700, 300) }),
      el({ tag: "li", text: "1. Draft the page in the editor", parents: [1], style: at(60, 60, 700, 30) }),
      el({ tag: "li", text: "2. Review the copy for slop", parents: [1], style: at(60, 100, 700, 30) }),
      el({ tag: "li", text: "3. Publish and share the link", parents: [1], style: at(60, 140, 700, 30) }),
      el({ tag: "p", text: "Most teams finish in under an hour once the draft exists.", style: at(60, 190, 700, 30) }),
    ],
  };

  assert.deepEqual(Object.keys(cases).sort(), [...MACRO_IDS].sort(), "every registered shape has a fixture");
  for (const [expected, elements] of Object.entries(cases)) {
    const r = classifyMacrostructure(elements, { width: 1280, height: 800 });
    assert.equal(r.shape, expected, `${expected} fixture must classify as itself, got ${r.shape} (${r.signals.join("; ")})`);
    assert.ok(r.confidence >= 0.5, `${expected} confidence must clear the reporting floor`);
  }
});

test("macrostructure: an empty snapshot returns unknown", () => {  for (const snap of [{ elements: [] }, { viewport: { width: 1280, height: 800 }, elements: [] }]) {
    const r = classifyMacrostructure(snap.elements || [], { width: 1280, height: 800 });
    assert.equal(r.shape, "unknown");
    assert.equal(r.confidence, 0);
    assert.deepEqual(r.signals, []);
  }
});

test("macrostructure: a near-empty snapshot (one stray element) returns unknown, not a guess", () => {
  const one = [el({ tag: "p", text: "Hello", style: at(0, 0, 200, 24) })];
  const r = classifyMacrostructure(one, { width: 1280, height: 800 });
  assert.equal(r.shape, "unknown");
  assert.equal(r.confidence, 0);
});

test("macrostructure: a background-only element list (no text, no structure) returns unknown", () => {
  const chrome = [
    el({ tag: "div", classes: ["wrapper"], style: at(0, 0, 1280, 800) }),
    el({ tag: "div", classes: ["inner"], style: at(40, 40, 1200, 720) }),
    el({ tag: "div", classes: ["spacer"], style: at(0, 780, 1280, 20) }),
    el({ tag: "div", classes: ["spacer"], style: at(0, 800, 1280, 20) }),
  ];
  const r = classifyMacrostructure(chrome, { width: 1280, height: 800 });
  assert.equal(r.shape, "unknown");
});

// ---------------------------------------------------------------------------
// Descriptive evidence — never a violation
// ---------------------------------------------------------------------------

test("macrostructure: never adds a point, a match, or moves the score/verdict", () => {
  const snaps = [bentoSnapshot(), statSnapshot(), documentSnapshot(), workbenchSnapshot(), splitSnapshot()];
  for (const snap of snaps) {
    const report = scanRender(snap);
    const { macrostructure, ...withoutMacro } = report;
    assert.ok(macrostructure && typeof macrostructure.shape === "string", "shape is attached");
    // The ONLY difference the classifier can make is the descriptive field.
    assert.deepEqual(Object.keys(withoutMacro).sort(), [
      "categories",
      "checks",
      "clean",
      "engine",
      "input",
      "matches",
      "score",
      "totalPoints",
      "verdict",
      "version",
    ]);
    // Scores/matches are a pure function of the checks, so a shape can never
    // be the reason one changed: recompute with classification disabled and
    // compare the numbers directly.
    const noMacro = { ...snap, macrostructure: "disabled" };
    const again = scanRender(noMacro);
    assert.equal(again.score, report.score);
    assert.equal(again.totalPoints, report.totalPoints);
    assert.equal(again.verdict, report.verdict);
    assert.equal(again.clean, report.clean);
    assert.deepEqual(again.matches, report.matches);
  }
});

test("macrostructure: the render report carries the shape but no match for it", () => {
  const report = scanRender(bentoSnapshot());
  assert.ok(report.macrostructure, "macrostructure present on the render report");
  assert.equal(typeof report.macrostructure.confidence, "number");
  assert.ok(Array.isArray(report.macrostructure.signals));
  // No check id may name a shape: shapes are not rules.
  for (const id of MACRO_IDS) {
    assert.ok(!report.matches.some((m) => m.id === id || m.category === id), `${id} must never be a match`);
  }
});

test("macrostructure: scoring is identical whether or not a shape is recognised", () => {
  // The bento snapshot also trips r-section-rhythm; the empty one cannot.
  // What matters is that the shape classification contributes zero points.
  const bento = scanRender(bentoSnapshot());
  const withoutCards = scanRender(SNAP([el({ tag: "main", style: at(0, 0, 1280, 800) })]));
  assert.equal(withoutCards.macrostructure.shape, "unknown");
  // The cleaner snapshot scores no worse purely because its shape is unknown.
  assert.ok(bento.score >= withoutCards.score);
  assert.equal(withoutCards.totalPoints, 0, "an empty page carries no points at all");
});

// ---------------------------------------------------------------------------
// Determinism + robustness
// ---------------------------------------------------------------------------

test("macrostructure: same snapshot → identical classification", () => {
  for (const make of [bentoSnapshot, statSnapshot, documentSnapshot, workbenchSnapshot, splitSnapshot]) {
    const a = JSON.stringify(scanRender(make()).macrostructure);
    const b = JSON.stringify(scanRender(make()).macrostructure);
    assert.equal(a, b);
  }
});

test("macrostructure: hostile element values cannot crash the classifier", () => {
  const junk = [
    { tag: 42, text: {}, classes: "nope", parents: "x", style: { rect: "bad", fontSizePx: "16" } },
    { tag: "img", style: null },
    null,
    undefined,
    7,
  ];
  assert.doesNotThrow(() => scanRender({ elements: junk }));
  const r = scanRender({ elements: junk });
  assert.equal(r.macrostructure.shape, "unknown");
});

test("macrostructure: hidden elements are not counted as structure", () => {
  const visible = workbenchSnapshot().elements;
  const hiddenCards = [];
  for (let i = 0; i < 9; i++) {
    hiddenCards.push(
      el({
        classes: ["card"],
        text: "Hidden tile",
        parents: [0],
        style: { ...at(i * 100, 0, 90, 90), display: "none" },
      })
    );
  }
  const withHidden = classifyMacrostructure([...visible, ...hiddenCards], { width: 1280, height: 800 });
  const withoutHidden = classifyMacrostructure(visible, { width: 1280, height: 800 });
  assert.equal(withHidden.shape, withoutHidden.shape, "display:none tiles must not change the reading");
});
