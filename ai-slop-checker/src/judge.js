"use strict";
/**
 * Lazynext AI Slop Checker — judge mode (src/judge.js).
 *
 * `--judge` turns "judgement tells" into a deterministic checklist. The
 * scanner answers "how much slop?"; judgeReport answers "what would a
 * sharp design partner actually say?" — a machine-built review with three
 * parts:
 *
 *   1. THE 5-QUESTION REVIEW (purpose / audience / decision / variety /
 *      defaults) — human questions with machine-flagged signals. Each
 *      question carries `hints` (how a reviewer answers it) and a
 *      `verdictHint` (what a passing answer looks like). Where scan
 *      evidence bears on a question, `signals` lists the detected tells
 *      so the human checks them first. The questions themselves are
 *      labelled as human steps — the machine never answers them.
 *
 *   2. THE CRAFT FLOOR — the six non-negotiable quality rules. Each item
 *      is mapped to machine evidence ONLY where the evidence exists:
 *      text hierarchy / spacing / fake data / decorative effects map to
 *      scanner design patterns; contrast and alignment need computed
 *      styles (r-contrast, geometry) and are emitted as guidance
 *      checkboxes — never as fake machine verdicts.
 *
 *   3. REFUSAL SCAFFOLDS — the professional sentences to send when the
 *      floor passes but the bar does not (the reviewer's words).
 *
 * The final verdict (PASS | REVIEW | REFUSE) is computed ONLY from the
 * machine-verifiable parts: REFUSE when a machine-checked floor item
 * fails, REVIEW when machine objections are found, PASS only when
 * neither fires. A machine PASS is still labelled as requiring the human
 * checklist below. Deterministic: same input, same report, no LLM.
 *
 * Soft tells (sentence spread, paragraph shape, parallel clauses) are
 * attached as `softTells`. That advisory score never changes `scan.score`
 * and never changes the verdict.
 */

const { scanText, scanHtml } = require("./scanner.js");
const { scanProject } = require("./project-scanner.js");
const corpus = require("../data/slop-patterns.js");
const { scoreInput, formatSoftTellLines } = require("./soft-tells.js");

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
// this module accepts (text/html/project). Contrast and alignment are NOT —
// they need computed styles — so they ship as human-checkbox items with
// guidance, never as machine verdicts.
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
// Scan normalization (one uniform view for text/html/project)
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
 * judgeReport({ text? | html? | project? }, { mode? }) — the deterministic
 * judge checklist. Exactly one input. `mode` is an optional review stance
 * from JUDGE_MODES (default: unweighted, unchanged behaviour). A mode is a
 * lens: it reorders the checklist sections and re-weights machine objections,
 * never the detection — `scan` is byte-identical across modes.
 *
 * Returns:
 *  { engine, version, input, mode, scan, fiveQuestionReview, craftFloor,
 *    craftFloorMet, refusalScaffolds, softTells, summary }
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
    raw = scanText(text);
    inputDesc = { type: "text", length: text.length };
  } else if (html !== undefined) {
    if (typeof html !== "string") throw new TypeError("html must be a string");
    raw = scanHtml(html);
    inputDesc = { type: "html", length: html.length };
  } else {
    if (typeof project !== "string" || project.length === 0) {
      throw new TypeError("project must be a non-empty directory path");
    }
    raw = scanProject(project);
    inputDesc = { type: "project", dir: project, filesScanned: raw.summary.filesScanned };
  }

  return reviewScan(raw, inputDesc, mode, { text, html });
}

// The server calls this with a report it computed from supplied files.
// The public API never accepts a client-provided verdict or scan report.
function judgeScannedProject(raw, mode) {
  return reviewScan(raw, { type: "project", dir: "inline", filesScanned: raw.summary.filesScanned },
    resolveJudgeMode(mode));
}

function reviewScan(raw, inputDesc, mode, source = {}) {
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

  const softTells = scoreInput(source);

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
// Human-readable render for the CLI
// ---------------------------------------------------------------------------

/** Build the human report lines. Shared by the CLI (--judge). */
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
  for (const line of formatSoftTellLines(r.softTells)) lines.push(line);

  lines.push("");
  lines.push(`VERDICT: ${r.summary.verdict}`);
  for (const reason of r.summary.reasons) lines.push(`  - ${reason}`);
  lines.push(`  ${r.summary.note}`);
  return lines;
}

function formatJudge(r) {
  return formatJudgeLines(r).join("\n");
}

module.exports = {
  judgeReport,
  judgeScannedProject,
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