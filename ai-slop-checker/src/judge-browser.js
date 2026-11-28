"use strict";
/**
 * Lazynext AI Slop Checker — judge mode for the no-build web checker
 * (src/judge-browser.js).
 *
 * Browser-safe UMD twin of src/judge.js: the SAME judgement checklist —
 * the 5-question review, the craft-floor gate, refusal scaffolds, and the
 * machine-computed PASS | REVIEW | REFUSE verdict — running fully
 * in-browser via window.SlopScanner + window.SlopPatterns, with zero
 * build and no CDNs. The Node entry (require("./judge-browser.js")) loads
 * the same module through the CommonJS arm so the parity test can pin
 * judge-browser output byte-for-byte against src/judge.js.
 *
 * Input contract (same one-of rule as src/judge.js):
 *   { text }    plain text  -> scanText
 *   { html }    HTML markup -> scanHtml  (design floor machine-checkable)
 *   { project } a PRE-SCANNED project report object (the shape returned by
 *               scanProjectBrowser / node scanProject), NOT a directory
 *               path — the browser has no filesystem, so the caller scans
 *               first (the folder tab already produces the report) and the
 *               judge pools its files identically to the Node judge's
 *               project mode. A dir-path string is rejected with a clear
 *               TypeError naming the object contract.
 *
 * Parity rule: the tables (FIVE_QUESTIONS / CRAFT_FLOOR /
 * REFUSAL_SCAFFOLDS), the verdict computation, and the soft-tell advisory
 * are kept in sync with src/judge.js. The soft-tell source is inlined
 * between the SOFT-TELLS markers (byte-identical to src/soft-tells.js) so
 * the no-build page can score without a new script tag. test/judge-browser.test.js
 * deep-compares the full JSON report against src/judge.js.
 */


/* BEGIN SOFT-TELLS */
"use strict";
/**
 * Lazynext AI Slop Checker — soft-tell advisory scorer.
 *
 * Structural tells that a word list cannot see: sentences of almost equal
 * length, paragraphs poured into one mold, three-part clauses (or three
 * sentences) that repeat one shape, and epoch-setting preambles
 * ("in today's fast-paced world"). These are advisory. They never change
 * the deterministic scan score and never flip PASS | REVIEW | REFUSE.
 *
 * Thresholds are precision-first. A signal fires only on a tight shape.
 * test/soft-tells.test.js re-measures precision against the labeled cases
 * and the clean bench corpus; a false positive there fails the build.
 */

(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.SlopSoftTells = api;
})(typeof globalThis !== "undefined" ? globalThis : typeof self !== "undefined" ? self : this, function () {

const DRIVES_DETERMINISTIC_SCORE = false;

function wordsOf(sentence) {
  return String(sentence)
    .replace(/[“”«»"']/g, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function mean(xs) {
  let s = 0;
  for (const n of xs) s += n;
  return s / xs.length;
}

function stdev(xs) {
  const m = mean(xs);
  let v = 0;
  for (const n of xs) v += (n - m) * (n - m);
  return Math.sqrt(v / xs.length);
}

function splitSentences(block) {
  const flat = String(block).replace(/\s+/g, " ").trim();
  if (!flat) return [];
  return flat
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“])/)
    .map((s) => s.trim())
    .filter((s) => wordsOf(s).length >= 5);
}

function paragraphsOf(text) {
  return String(text)
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => wordsOf(p).length >= 12);
}

function sentenceSpread(text) {
  const sentences = splitSentences(text);
  if (sentences.length < 4) return null;
  const lens = sentences.map((s) => wordsOf(s).length);
  const m = mean(lens);
  if (m < 6 || m > 28) return null;
  const range = Math.max(...lens) - Math.min(...lens);
  const cv = stdev(lens) / m;
  // Four or more sentences whose lengths barely move. Product copy in the
  // clean corpus spreads by 4+ words; that stays under this bar.
  // Range of 2 still describes ordinary notes ("two days" next to "Monday
  // at ten"). Only a spread of one word or less is the poured-mold tell.
  if (range > 1 || cv >= 0.1) return null;
  return {
    id: "sentence-spread",
    detail: `${sentences.length} sentences, word-count range ${range}, variation ${(cv * 100).toFixed(1)}% — lengths barely move.`,
    evidence: { sentences: sentences.length, range, variation: Number(cv.toFixed(3)) },
  };
}

function paragraphShape(text) {
  const paras = paragraphsOf(text);
  if (paras.length < 3) return null;
  const counts = paras.map((p) => splitSentences(p).length);
  const lens = paras.map((p) => wordsOf(p).length);
  const sameCount = counts.every((n) => n >= 2 && n <= 3 && n === counts[0]);
  const m = mean(lens);
  const cv = stdev(lens) / m;
  const range = Math.max(...lens) - Math.min(...lens);
  if (sameCount && cv < 0.08 && range / m < 0.12) {
    return {
      id: "paragraph-shape",
      detail: `${paras.length} paragraphs share one sentence count (${counts[0]}) and nearly one length.`,
      evidence: { paragraphs: paras.length, sentenceCount: counts[0], variation: Number(cv.toFixed(3)) },
    };
  }
  const lastSentences = splitSentences(paras[paras.length - 1]);
  const last = lastSentences[lastSentences.length - 1] || "";
  const conclusion = /^(In conclusion|In summary|To summarize|Ultimately|Overall),/i.test(last);
  const priorSame = counts.slice(0, -1).every((n) => n >= 2 && n === counts[0]);
  if (conclusion && wordsOf(last).length >= 14 && paras.length >= 3 && priorSame) {
    return {
      id: "paragraph-shape",
      detail: "The last sentence is a conclusion template after uniform paragraphs.",
      evidence: { paragraphs: paras.length, conclusion: true },
    };
  }
  return null;
}

function parallelClauses(text) {
  const sentences = splitSentences(text);
  const flat = String(text).replace(/\s+/g, " ");
  const re = /([^,.;:!?]{12,80}),\s+([^,.;:!?]{12,80}),\s+and\s+([^,.;:!?]{12,90})/gi;
  let match;
  while ((match = re.exec(flat))) {
    const parts = [match[1], match[2], match[3]].map((s) => s.trim());
    const lens = parts.map((p) => wordsOf(p).length);
    if (lens.some((n) => n < 6 || n > 12)) continue;
    if (Math.max(...lens) - Math.min(...lens) > 1) continue;
    // "the first …, the second …, and the third …" is an ordered spec,
    // not a rhetorical tricolon. Leave enumerations alone.
    if (/\b(first|second|third|fourth|fifth)\b/i.test(parts.join(" "))) continue;
    return {
      id: "parallel-clauses",
      detail: `Three clauses of ${lens.join("/")} words: “${parts[0]}”, “${parts[1]}”, and “${parts[2]}”.`,
      evidence: { words: lens },
    };
  }

  for (let i = 0; i + 2 < sentences.length; i++) {
    const trio = sentences.slice(i, i + 3);
    const lens = trio.map((s) => wordsOf(s).length);
    if (lens.some((n) => n < 8)) continue;
    if (Math.max(...lens) - Math.min(...lens) > 1) continue;
    const prefixes = trio.map((s) => wordsOf(s).slice(0, 3).join(" ").toLowerCase().replace(/[^a-z0-9 ]/g, ""));
    if (prefixes[0].split(" ").length < 3) continue;
    if (prefixes.every((p) => p === prefixes[0])) {
      return {
        id: "parallel-clauses",
        detail: `Three sentences open with “${prefixes[0]}” at ${lens.join("/")} words.`,
        evidence: { words: lens, opening: prefixes[0] },
      };
    }
  }
  return null;
}

/**
 * Epoch-setting preamble family: "in today's fast-paced world",
 * "in today's digital landscape", "in an ever-changing world". The opener
 * frames the sentence with scenery instead of making a claim, which is the
 * tell — not the individual words. Precision first: every branch names a
 * hype noun pair, so ordinary copy ("in today's market", "in this world")
 * stays silent, and only hyphen/space/apostrophe variants are tolerated.
 */
function preambleFamily(text) {
  const flat = String(text).replace(/\s+/g, " ");
  const re =
    /\bin\s+(?:today['’]?s\s+(?:fast[\s-]?paced\s+world|digital\s+landscape)|an\s+ever[\s-]?changing\s+world)\b/gi;
  const hits = [];
  let match;
  while (hits.length < 8 && (match = re.exec(flat))) hits.push(match[0].replace(/\s+/g, " "));
  if (hits.length === 0) return null;
  const phrases = [...new Set(hits.map((h) => h.toLowerCase()))];
  const shown = phrases.map((p) => `“${p}”`).join(", ");
  return {
    id: "preamble-cliche",
    detail: `${hits.length === 1 ? "One epoch-setting opener" : `${hits.length} epoch-setting openers`} (${shown}): scenery before the claim.`,
    evidence: { matches: hits.length, phrases },
  };
}

function plainTextFromHtml(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#\d+;/g, " ");
}

/**
 * scoreSoftTells(text) → advisory report.
 * advisoryScore is 0 when nothing fired, otherwise 34 per signal (cap 100).
 * drivesDeterministicScore is always false.
 */
function scoreSoftTells(text) {
  const source = typeof text === "string" ? text : "";
  const signals = [];
  if (source.trim()) {
    for (const found of [sentenceSpread(source), paragraphShape(source), parallelClauses(source), preambleFamily(source)]) {
      if (found) signals.push(found);
    }
  }
  signals.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const advisoryScore = signals.length === 0 ? 0 : Math.min(100, signals.length * 34);
  return {
    drivesDeterministicScore: DRIVES_DETERMINISTIC_SCORE,
    appliedToVerdict: false,
    advisoryScore,
    signals,
    note: "Advisory structural score only. It does not change the scan score or the PASS | REVIEW | REFUSE verdict.",
  };
}

/**
 * scoreInput({ text?, html? }) — text and HTML are scored; a project
 * report does not retain source text, so the advisory score stays null
 * rather than inventing one. Same object from the Node judge and the
 * browser judge.
 */
function scoreInput(input) {
  const src = input || {};
  if (typeof src.text === "string") return scoreSoftTells(src.text);
  if (typeof src.html === "string") return scoreSoftTells(plainTextFromHtml(src.html));
  return {
    drivesDeterministicScore: DRIVES_DETERMINISTIC_SCORE,
    appliedToVerdict: false,
    advisoryScore: null,
    signals: [],
    skipped: "project reports do not keep the source text, so structural soft tells are not scored",
    note: "Advisory structural score only. It does not change the scan score or the PASS | REVIEW | REFUSE verdict.",
  };
}

function formatSoftTellLines(report) {
  const lines = [];
  if (!report) return lines;
  lines.push("SOFT TELLS  [advisory — not part of the score or the verdict]");
  if (report.skipped) {
    lines.push(`  skipped — ${report.skipped}`);
    return lines;
  }
  if (!report.signals || report.signals.length === 0) {
    lines.push("  none — sentence lengths, paragraph shape, and parallel clauses stay varied");
  } else {
    lines.push(`  advisory score: ${report.advisoryScore}/100 (not added to the scan score)`);
    for (const s of report.signals) lines.push(`  - ${s.id}: ${s.detail}`);
  }
  return lines;
}

return {
  scoreSoftTells,
  scoreInput,
  formatSoftTellLines,
  plainTextFromHtml,
  sentenceSpread,
  paragraphShape,
  parallelClauses,
  preambleFamily,
  DRIVES_DETERMINISTIC_SCORE,
};
});
/* END SOFT-TELLS */

(function (root, factory) {
  const api = factory(
    typeof module !== "undefined" && module.exports
      ? require("./scanner.js")
      : root.SlopScanner,
    typeof module !== "undefined" && module.exports
      ? require("../data/slop-patterns.js")
      : root.SlopPatterns
  );
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else if (typeof window !== "undefined") {
    window.SlopJudge = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : typeof self !== "undefined" ? self : this, function (scanner, corpus) {

const ENGINE_NAME = "lazynext-ai-slop-checker-judge";
const CLEAN_THRESHOLD = 9;

// ---------------------------------------------------------------------------
// Judge modes (v1.5.0) — named review stances.
//
// A mode is a LENS over the same evidence, never a different scan. It changes
// exactly two things and nothing else:
//
//   1. EMPHASIS — which checklist section leads, and the order inside each
//      section, so the report opens on what that stance cares about first.
//   2. VERDICT WEIGHTING — per-severity weights for machine objections plus
//      the weighted-objection threshold at which the verdict rises to REVIEW.
//
// A mode can never change the detection: `scan.matches`, `scan.score` and the
// craft-floor machine flags are identical across every mode. It also can
// never create or suppress a REFUSE: a flagged machine-checkable floor item
// refuses in every stance, because the floor is a measurement, not an opinion.
//
// `default` reproduces the pre-1.5.0 report exactly (registry ordering, every
// objection worth one point, any objection reaches REVIEW).
// MUST stay identical to src/judge.js (parity is test-pinned).
// ---------------------------------------------------------------------------

/** Registry order — the default stance's ordering, and the tie-break source. */
const QUESTION_ORDER = ["purpose", "audience", "decision", "variety", "defaults"];
const FLOOR_ORDER = ["contrast", "alignment", "text-hierarchy", "spacing", "no-fake-data", "no-decorative-effects"];

const DEFAULT_MODE = {
  id: "default",
  name: "Default",
  desc: "The unweighted stance: sections in guide order, every objection worth one point, any objection reaches REVIEW.",
  leads: "fiveQuestionReview",
  questionOrder: QUESTION_ORDER,
  floorOrder: FLOOR_ORDER,
  severityWeights: { 1: 1, 2: 1, 3: 1 },
  reviewThreshold: 1,
};

const MODE_PROFILES = [
  {
    id: "audit",
    name: "Audit",
    desc: "The receipts pass: the craft floor leads because an audit is a defect list before it is an opinion, and every machine objection counts.",
    leads: "craftFloor",
    questionOrder: ["defaults", "decision", "variety", "purpose", "audience"],
    floorOrder: ["contrast", "alignment", "text-hierarchy", "spacing", "no-fake-data", "no-decorative-effects"],
    severityWeights: { 1: 1, 2: 1, 3: 1 },
    reviewThreshold: 1,
  },
  {
    id: "critique",
    name: "Critique",
    desc: "The thinking pass: purpose and audience lead, warn-class nits are discounted, and only substantial objections reach REVIEW.",
    leads: "fiveQuestionReview",
    questionOrder: ["purpose", "audience", "decision", "variety", "defaults"],
    floorOrder: ["text-hierarchy", "spacing", "no-decorative-effects", "no-fake-data", "contrast", "alignment"],
    severityWeights: { 1: 0.5, 2: 1.5, 3: 2 },
    reviewThreshold: 2,
  },
  {
    id: "craft-floor",
    name: "Craft floor",
    desc: "The non-negotiables pass: the six floor items lead and the copy must collect three points of objection before it alone reaches REVIEW.",
    leads: "craftFloor",
    questionOrder: ["defaults", "decision", "purpose", "variety", "audience"],
    floorOrder: ["contrast", "alignment", "text-hierarchy", "spacing", "no-fake-data", "no-decorative-effects"],
    severityWeights: { 1: 1, 2: 1, 3: 1 },
    reviewThreshold: 3,
  },
  {
    id: "polish",
    name: "Polish",
    desc: "The small-cuts pass: the page mostly satisfies, so warn-class noise is heavily discounted and only a hard objection forces REVIEW.",
    leads: "fiveQuestionReview",
    questionOrder: ["variety", "decision", "defaults", "purpose", "audience"],
    floorOrder: ["no-decorative-effects", "spacing", "text-hierarchy", "no-fake-data", "contrast", "alignment"],
    severityWeights: { 1: 0.25, 2: 0.5, 3: 1 },
    reviewThreshold: 1,
  },
  {
    id: "harden",
    name: "Harden",
    desc: "The ship-safety pass: the floor leads and every objection counts double, because one more fix is cheaper than one shipped defect.",
    leads: "craftFloor",
    questionOrder: ["decision", "defaults", "variety", "purpose", "audience"],
    floorOrder: ["contrast", "alignment", "no-fake-data", "text-hierarchy", "spacing", "no-decorative-effects"],
    severityWeights: { 1: 2, 2: 2, 3: 2 },
    reviewThreshold: 1,
  },
  {
    id: "distill",
    name: "Distill",
    desc: "The cut pass: warn-class tells are ignored for the verdict and two points of substantive objection are needed, keeping only what changes the page.",
    leads: "fiveQuestionReview",
    questionOrder: ["purpose", "decision", "variety", "defaults", "audience"],
    floorOrder: ["no-fake-data", "no-decorative-effects", "text-hierarchy", "spacing", "contrast", "alignment"],
    severityWeights: { 1: 0, 2: 1, 3: 2 },
    reviewThreshold: 2,
  },
];

/** The six named stances, in vocabulary order. Exported for CLI/API docs. */
const JUDGE_MODES = MODE_PROFILES.map((m) => ({ id: m.id, name: m.name, desc: m.desc }));
/** The six ids (without `default`), stable order. */
const JUDGE_MODE_IDS = MODE_PROFILES.map((m) => m.id);
// `default` is a valid name to ask for explicitly (it is the absence of a
// lens, not an unknown mode), so it resolves without the fallback flag.
const MODE_BY_ID = new Map([[DEFAULT_MODE.id, DEFAULT_MODE], ...MODE_PROFILES.map((m) => [m.id, m])]);

/**
 * Resolve a requested mode id.
 *
 * Unknown or blank ids FALL BACK to `default` (they never throw: a reviewer
 * passing a typo still gets a usable report) and the fallback is recorded in
 * the report as `mode.fallback: true` so the substitution is visible rather
 * than silent. Case and surrounding whitespace are ignored.
 */
function resolveJudgeMode(requested) {
  if (requested === undefined || requested === null) {
    return { profile: DEFAULT_MODE, requested: DEFAULT_MODE.id, fallback: false };
  }
  const norm = String(requested).trim().toLowerCase();
  const found = MODE_BY_ID.get(norm);
  if (found) return { profile: found, requested: norm, fallback: false };
  return { profile: DEFAULT_MODE, requested: norm, fallback: true };
}

/** Reorder checklist items by a mode's id order (stable for unknown ids). */
function orderByMode(items, order) {
  if (!order) return items;
  const rank = new Map(order.map((id, i) => [id, i]));
  return items
    .map((item, i) => ({ item, i, r: rank.has(item.id) ? rank.get(item.id) : order.length + i }))
    .sort((a, b) => a.r - b.r)
    .map((x) => x.item);
}

/** Weighted objection points for a match list under a mode's weights. */
function weightedObjections(matches, mode) {
  let total = 0;
  for (const m of matches) {
    const w = mode.severityWeights[m.severity];
    total += typeof w === "number" ? w : 0;
  }
  return Math.round(total * 100) / 100;
}

// ---------------------------------------------------------------------------
// The 5-question review (docs/design-review-guide.md §5), with the machine
// signals that bear on each question. Deterministic, data-driven tables.
// MUST stay identical to src/judge.js (parity is test-pinned).
// ---------------------------------------------------------------------------

const FIVE_QUESTIONS = [
  {
    id: "purpose",
    question: "What is this for?",
    hints: [
      "Name the page's ONE job in one sentence.",
      "If you cannot name it, the page is hedging — and the hedge is the slop.",
      "Every section should serve that one job; anything that does not is up for cuts.",
    ],
    verdictHint: "Pass = you can state the one job in one sentence, and every section serves it.",
    signalCategories: [
      "filler-phrases",
      "throat-clearing",
      "faux-insight",
      "importance-puffery",
      "weasel-attribution",
      "business-jargon",
      "meta-commentary",
      "vague-declaratives",
    ],
  },
  {
    id: "audience",
    question: "Who is it for?",
    hints: [
      "Describe a real person in a real context — job, stakes, situation.",
      '"Everyone" is not an audience; it is a default nobody chose.',
      "The copy should name that person's job, stakes, or situation.",
    ],
    verdictHint: "Pass = you can name the exact person and context the page speaks to.",
    signalCategories: [],
  },
  {
    id: "decision",
    question: "Does it decide?",
    hints: [
      "Every element should have a chosen importance.",
      "If the hero, the first card, the primary button and the footer CTA all shout, nothing leads.",
      "Hierarchy is a decision, not a cascade of emphasis.",
    ],
    verdictHint: "Pass = a clear single hierarchy — one element leads per screen.",
    signalPatternIds: ["d-flat-type", "d-display-headline", "d-kicker", "d-caps-card-grid"],
  },
  {
    id: "variety",
    question: "Does it vary?",
    hints: [
      "The rhythm of sections, the weight of sentences, the shape of cards.",
      "Uniformity everywhere is the machine's comfort zone.",
      "Variation should encode meaning, not decorate it.",
    ],
    verdictHint: "Pass = sections, cards and sentences vary in ways that signal relative importance.",
    signalPatternIds: ["d-one-gap", "d-caps-card-grid", "d-section-numbers"],
  },
  {
    id: "defaults",
    question: "Does it use defaults nobody chose?",
    hints: [
      "The gradient, the Inter font, the equal cards, the \"seamless\" line.",
      "Name the default; then decide whether to keep it deliberately.",
      "A default only becomes slop when you cannot justify it (the Reflex gate).",
    ],
    verdictHint: "Pass = every AI-default visible is either removed or kept for a named reason.",
    anyDesign: true,
  },
];

// ---------------------------------------------------------------------------
// The craft floor (docs/design-review-guide.md §4). `evidenceIds` lists the
// scanner pattern ids that constitute machine evidence for the item;
// `checkableFromScan` says whether the item is verifiable from the inputs
// this module accepts (text/html/project report). Contrast and alignment
// are NOT — they need computed styles — so they ship as human-checkbox
// items with guidance, never as machine verdicts.
// ---------------------------------------------------------------------------

const CRAFT_FLOOR = [
  {
    id: "contrast",
    name: "Contrast",
    desc: "Text over its real (computed) background: ≥ 4.5:1 for normal text, ≥ 3:1 for large text (24px+, or 18.66px+ bold).",
    checkableFromScan: false,
    guidance:
      "Not machine-checkable from a text/HTML scan — contrast needs computed styles. Run the rendered checks (r-contrast over a snapshot, src/render-checks.js) or measure in a browser; then check the box.",
  },
  {
    id: "alignment",
    name: "Alignment",
    desc: "Things that look aligned must be aligned by the same grid — shared axes share an edge within 1px, never by eye-felt.",
    checkableFromScan: false,
    guidance:
      "Not machine-checkable without computed geometry. Check hairline-off misalignment by eye (two elements sharing a visual axis must share an edge within 1px), then check the box.",
  },
  {
    id: "text-hierarchy",
    name: "Text hierarchy",
    desc: "One type scale doing real work — a size step is a promise about importance; kickers must not read as body or shout past the heading.",
    checkableFromScan: true,
    evidenceIds: ["d-flat-type", "d-display-headline", "d-kicker"],
    guidance: "Machine evidence: d-flat-type (headings at body size), d-display-headline (full-sentence display headlines), d-kicker (tracked-caps labels above headings).",
  },
  {
    id: "spacing",
    name: "Spacing",
    desc: "Space by relationship, not by one gap value stamped everywhere — tight inside groups, generous between.",
    checkableFromScan: true,
    evidenceIds: ["d-one-gap"],
    guidance: "Machine evidence: d-one-gap (one spacing value repeated across independent blocks).",
  },
  {
    id: "no-fake-data",
    name: "No fake data",
    desc: "Invented metrics (\"10,000+ users\"), badges that manufacture buzz, avatar grids standing in for social proof — if the number is real, name its source.",
    checkableFromScan: true,
    evidenceIds: ["d-stat-row", "d-badge-spam", "d-avatar-grid"],
    guidance: "Machine evidence: d-stat-row (round invented stat rows), d-badge-spam (\"New!/Hot!/beta\" pills), d-avatar-grid (generic face grids).",
  },
  {
    id: "no-decorative-effects",
    name: "No decorative text-effects",
    desc: "Gradient-crushed headline text, all-caps-with-wayward-tracking labels, glued arrows (learn-more-→).",
    checkableFromScan: true,
    evidenceIds: ["d-gradient-text", "d-crushed-tracking", "d-glued-arrow"],
    guidance: "Machine evidence: d-gradient-text, d-crushed-tracking, d-glued-arrow.",
  },
];

// ---------------------------------------------------------------------------
// Refusal scaffolds (docs/design-review-guide.md §6) — the professional
// sentences to send when the floor passes but the bar does not.
// ---------------------------------------------------------------------------

const REFUSAL_SCAFFOLDS = [
  {
    name: "The shape is wrong — here is the shape I'd choose",
    when: "Craft passes, but the section shape is the machine's landing page (kicker + huge claim + six equal cards).",
    text: "The craft is fine — the contrast passes, the type is clean. The problem is the shape: a kicker, a huge claim, and six equal cards is the machine's landing page, not this product's. I'd cut the kicker, make the first card state the single promise, and let the other five be tertiary.",
  },
  {
    name: "The claim outruns the evidence",
    when: "\"Seamless\" / \"revolutionary\" / stat-row claims above the fold with nothing behind them below.",
    text: "You say \"seamless\" and \"revolutionary\" above the fold, but the page shows three features. The fix is not better adjectives — it is one sentence about the actual hardest thing this product solves.",
  },
  {
    name: "The floor passes, the bar is the problem",
    when: "Nothing is broken and nothing is chosen — every pixel defensible, nothing memorable.",
    text: "Nothing here is broken and nothing here is chosen. Every pixel is defensible and nothing is memorable. Let's start from the one thing a visitor must understand in five seconds, and rebuild the hierarchy from that.",
  },
];

// ---------------------------------------------------------------------------
// Machine-signal helpers (deterministic)
// ---------------------------------------------------------------------------

function isDesignMatch(m) {
  return typeof m.category === "string" && m.category.startsWith("design-");
}

function isCopyMatch(m) {
  return !isDesignMatch(m);
}

/** Count distinct match ids (sorted by id) that fall in the given filter. */
function signalCounts(matches, opts) {
  const counts = new Map();
  for (const m of matches) {
    const hit =
      opts.anyDesign ? isDesignMatch(m) :
      opts.patternIds ? opts.patternIds.includes(m.id) :
      opts.categories ? opts.categories.includes(m.category) :
      false;
    if (hit) counts.set(m.id, (counts.get(m.id) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Build the 5-question review with machine-flagged signals, ordered by mode. */
function buildFiveQuestions(matches, mode = DEFAULT_MODE) {
  const items = FIVE_QUESTIONS.map((q) => ({
    id: q.id,
    question: q.question,
    hints: q.hints,
    verdictHint: q.verdictHint,
    signals: signalCounts(matches, q),
  }));
  return orderByMode(items, mode.questionOrder);
}

/**
 * Build the craft floor. `inputType` is "text" | "html" | "project".
 * Machine verdicts only where checkable: html/project scans can fire
 * design patterns; plain text cannot, so those items become human steps.
 */
function buildCraftFloor(matches, inputType, mode = DEFAULT_MODE) {
  const items = CRAFT_FLOOR.map((item) => {
    const checkable = item.checkableFromScan && inputType !== "text";
    const evidence = item.evidenceIds ? matches.filter((m) => item.evidenceIds.includes(m.id)) : [];
    const machine = checkable
      ? evidence.length > 0 ? "flag" : "ok"
      : "unchecked"; // human checkbox — never a fake machine verdict
    return {
      id: item.id,
      name: item.name,
      desc: item.desc,
      machine, // "ok" | "flag" | "unchecked"
      evidence: evidence.map((m) => m.id).sort(),
      humanCheckbox: !checkable,
      guidance: item.guidance,
    };
  });
  return orderByMode(items, mode.floorOrder);
}

// ---------------------------------------------------------------------------
// Scan normalization (one uniform view for text/html/project-report)
// ---------------------------------------------------------------------------

/** Flatten matches out of a scan report OR a project report. */
function scanView(reportOrProject) {
  if (reportOrProject && Array.isArray(reportOrProject.files)) {
    const matches = [];
    for (const f of reportOrProject.files) {
      if (f && f.report && Array.isArray(f.report.matches)) matches.push(...f.report.matches);
    }
    return {
      project: true,
      root: reportOrProject.root,
      score: reportOrProject.summary.score,
      verdict: reportOrProject.summary.verdict,
      clean: reportOrProject.summary.score <= CLEAN_THRESHOLD,
      matches,
      filesScanned: reportOrProject.summary.filesScanned,
      filesWithHits: reportOrProject.summary.filesWithHits,
      filesSkipped: reportOrProject.summary.filesSkipped,
      totalPoints: reportOrProject.summary.totalPoints,
    };
  }
  return {
    project: false,
    score: reportOrProject.score,
    verdict: reportOrProject.verdict,
    clean: reportOrProject.clean,
    matches: Array.isArray(reportOrProject.matches) ? reportOrProject.matches : [],
  };
}

// ---------------------------------------------------------------------------
// judgeReport
// ---------------------------------------------------------------------------

/**
 * judgeReport({ text? | html? | projectReport? }, { mode? }) — the
 * deterministic judge checklist. Exactly one input. `mode` is an optional
 * review stance from JUDGE_MODES (default: unweighted, unchanged behaviour).
 * Returns:
 *  { engine, version, input, mode, scan, fiveQuestionReview, craftFloor,
 *    craftFloorMet, refusalScaffolds, softTells, summary }
 * Identical shape and verdict as src/judge.js on the same input.
 */
function judgeReport(input, options = {}) {
  if (!input || typeof input !== "object") {
    throw new TypeError("judgeReport expects an input object");
  }
  const { text, html, project } = input;
  const kinds = [text !== undefined, html !== undefined, project !== undefined].filter(Boolean).length;
  if (kinds === 0) throw new TypeError("judgeReport needs one of: text, html, project");
  if (kinds > 1) throw new TypeError("judgeReport needs exactly one of: text, html, project");

  const mode = resolveJudgeMode(options && typeof options === "object" ? options.mode : undefined);

  let raw;
  let inputDesc;
  if (text !== undefined) {
    if (typeof text !== "string") throw new TypeError("text must be a string");
    raw = scanner.scanText(text);
    inputDesc = { type: "text", length: text.length };
  } else if (html !== undefined) {
    if (typeof html !== "string") throw new TypeError("html must be a string");
    raw = scanner.scanHtml(html);
    inputDesc = { type: "html", length: html.length };
  } else {
    // Browser mode: `project` is a PRE-SCANNED report object (the shape
    // scanProjectBrowser / node scanProject return), not a directory path.
    if (!project || typeof project !== "object" || !Array.isArray(project.files)) {
      throw new TypeError(
        "project must be a pre-scanned project report object ({ files: [{ name, report }], summary: {...} }) — the browser has no filesystem; scan first via scanProjectBrowser, then judge the report"
      );
    }
    raw = project;
    inputDesc = { type: "project", dir: project.root || "", filesScanned: project.summary ? project.summary.filesScanned : 0 };
  }

  const scan = scanView(raw);
  const matches = scan.matches;
  const copyTells = matches.filter(isCopyMatch).length;
  const designTells = matches.filter(isDesignMatch).length;

  const fiveQuestionReview = buildFiveQuestions(matches, mode.profile);
  const craftFloor = buildCraftFloor(matches, inputDesc.type, mode.profile);
  const floorFlags = craftFloor.filter((f) => f.machine === "flag");
  const craftFloorMet = floorFlags.length === 0;

  // ── Machine-computed verdict (ONLY from machine-verifiable parts) ──────
  // The floor is a measurement: a flagged floor item REFUSEs in every mode.
  // The mode only re-weights the objection side (how many points an
  // objection is worth, and how many points it takes to reach REVIEW).
  const reasons = [];
  let verdict;
  if (!craftFloorMet) {
    verdict = "REFUSE";
    for (const f of floorFlags) {
      reasons.push(`craft floor not met: ${f.name} — evidence: ${f.evidence.join(", ")}`);
    }
  } else {
    const objectionPoints = weightedObjections(matches, mode.profile);
    if (matches.length > 0 && objectionPoints >= mode.profile.reviewThreshold) {
      verdict = "REVIEW";
      if (copyTells > 0) reasons.push(`copy objections: ${copyTells} AI-dialect tell(s) in the copy`);
      if (designTells > 0) reasons.push(`design objections: ${designTells} AI-default design tell(s)`);
      if (reasons.length === 0) reasons.push(`score ${scan.score}/100 — above the clean threshold`);
      if (mode.profile.id !== "default") {
        reasons.push(`mode "${mode.profile.id}": weighted objections ${objectionPoints} >= threshold ${mode.profile.reviewThreshold}`);
      }
    } else if (matches.length > 0) {
      // Below the stance's bar: the tells are recorded, the verdict stays PASS.
      verdict = "PASS";
      reasons.push(
        `no floor violation; ${matches.length} objection(s) weigh ${objectionPoints} — below the "${mode.profile.id}" stance's threshold of ${mode.profile.reviewThreshold}`
      );
    } else {
      verdict = "PASS";
      reasons.push("no machine-verifiable floor violations and no machine objections");
    }
  }

  const soft = typeof globalThis !== "undefined" ? globalThis.SlopSoftTells : null;
  const softTells = soft
    ? soft.scoreInput({ text, html })
    : { drivesDeterministicScore: false, appliedToVerdict: false, advisoryScore: null, signals: [], note: "soft-tell module did not load" };

  const summary = {
    verdict,
    reasons,
    machineChecked: {
      floorItemsTotal: craftFloor.length,
      floorFlagged: floorFlags.length,
      floorOk: craftFloor.filter((f) => f.machine === "ok").length,
      floorUnchecked: craftFloor.filter((f) => f.machine === "unchecked").length,
      objections: matches.length,
      copyTells,
      designTells,
      weightedObjections: weightedObjections(matches, mode.profile),
    },
    humanStepsRequired: true,
    note:
      "Verdict computed ONLY from machine-verifiable parts. The 5-question review and any unchecked floor items are human steps — a human objection flips PASS to REVIEW, and REFUSE stands until the floor clears.",
  };

  return {
    engine: ENGINE_NAME,
    version: corpus.version,
    input: inputDesc,
    mode: {
      id: mode.profile.id,
      name: mode.profile.name,
      desc: mode.profile.desc,
      leads: mode.profile.leads,
      requested: mode.requested,
      fallback: mode.fallback,
    },
    scan,
    fiveQuestionReview,
    craftFloor,
    craftFloorMet,
    refusalScaffolds: REFUSAL_SCAFFOLDS,
    softTells,
    summary,
  };
}

// ---------------------------------------------------------------------------
// Human-readable render for the CLI (shared by --judge)
// ---------------------------------------------------------------------------

/** Build the human report lines. Same text as src/judge.js. */
function formatJudgeLines(r) {
  const lines = [];
  lines.push(`JUDGE — ${r.engine} v${r.version}`);
  if (r.input.type === "project") {
    lines.push(`Input:  project (${r.input.dir}) — ${r.input.filesScanned} file(s) scanned`);
  } else {
    lines.push(`Input:  ${r.input.type} (${r.input.length} chars)`);
  }
  lines.push(`Scan:   ${r.scan.score}/100 ${r.scan.verdict}${r.scan.clean ? " — clean" : ""} · ${r.scan.matches.length} match(es)`);
  if (r.mode) {
    lines.push(
      `Mode:   ${r.mode.id} (${r.mode.name}) — ${r.mode.leads === "craftFloor" ? "craft floor leads" : "the 5-question review leads"}` +
        `${r.mode.fallback ? ` — unknown mode "${r.mode.requested}", fell back to default` : ""}`
    );
    lines.push(`        ${r.mode.desc}`);
  }
  lines.push("");

  const five = () => {
    lines.push("THE 5-QUESTION REVIEW  [human steps — machine signals below each]");
    r.fiveQuestionReview.forEach((q, i) => {
      lines.push(`${i + 1}. ${q.question}`);
      if (q.signals.length) {
        for (const s of q.signals) lines.push(`     signal: ${s.count}× ${s.id}`);
      } else {
        lines.push(`     signal: no machine evidence detected for this question`);
      }
      lines.push(`     pass looks like: ${q.verdictHint}`);
    });
    lines.push("");
  };

  const floor = () => {
    lines.push("CRAFT FLOOR  [machine-checked where possible; unchecked = human step]");
    for (const f of r.craftFloor) {
      const mark = f.machine === "flag" ? "[FAIL]" : f.machine === "ok" ? "[ OK ]" : "[  ?  ]";
      lines.push(` ${mark} ${f.name}${f.evidence.length ? " — " + f.evidence.join(", ") : ""}`);
      if (f.machine === "unchecked") lines.push(`         human step: ${f.guidance}`);
    }
    lines.push("");
  };

  // The mode decides which section leads; the evidence inside each section is
  // the same either way.
  if (r.mode && r.mode.leads === "craftFloor") {
    floor();
    five();
  } else {
    five();
    floor();
  }

  lines.push("REFUSAL SCAFFOLDS  [the reviewer's words when the floor passes but the bar does not]");
  for (const s of r.refusalScaffolds) {
    lines.push(` · ${s.name}: ${s.text}`);
  }

  lines.push("");
  const softLines = (typeof globalThis !== "undefined" && globalThis.SlopSoftTells)
    ? globalThis.SlopSoftTells.formatSoftTellLines(r.softTells)
    : [];
  for (const line of softLines) lines.push(line);

  lines.push("");
  lines.push(`VERDICT: ${r.summary.verdict}`);
  for (const reason of r.summary.reasons) lines.push(`  - ${reason}`);
  lines.push(`  ${r.summary.note}`);
  return lines;
}

function formatJudge(r) {
  return formatJudgeLines(r).join("\n");
}

const api = {
  judgeReport,
  formatJudge,
  formatJudgeLines,
  resolveJudgeMode,
  FIVE_QUESTIONS,
  CRAFT_FLOOR,
  REFUSAL_SCAFFOLDS,
  JUDGE_MODES,
  JUDGE_MODE_IDS,
  ENGINE_NAME,
};

return api;
});