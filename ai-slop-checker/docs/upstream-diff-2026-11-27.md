# Upstream diff, 2026-11-27

What each of the five source projects contains at HEAD beyond the v1.4.6
`ATTRIBUTIONS.md` mapping, and what happened to every gap found.

This is the record behind the v1.5.0 absorption. It exists so the mapping in
`ATTRIBUTIONS.md` can be checked against a measurement rather than a memory,
and so a future reader can see what was deliberately left out instead of
assuming it was missed.

License identities re-verified at HEAD: MIT ×3 (`no-ai-slop`, `stop-slop`,
`hallmark`), Apache-2.0 ×2 (`impeccable`, `kill-ai-slop`). Copyright holders
and full license texts are in [`../NOTICE.md`](../NOTICE.md).

| Project | HEAD commit date | License |
|---|---|---|
| pbakaus/impeccable | 2026-11-28 | Apache-2.0 |
| petergyang/no-ai-slop | 2026-09-02 | MIT |
| hardikpandya/stop-slop | 2026-03-17 | MIT |
| yetone/kill-ai-slop | 2026-09-15 | Apache-2.0 |
| Nutlope/hallmark | 2026-11-11 | MIT |

---

## 1. pbakaus/impeccable — Apache-2.0

The largest of the five (~5,000 files), and the one where the earlier mapping
recorded the least. Structure at HEAD: a Rust workspace under `crates/`, a
`skill/reference/` corpus of 40+ documents, plugin mirrors for each coding
tool (`.claude/`, `.cursor/`, `.codex/`, `.gemini/`, …), a browser extension,
and `tests/`.

### Gaps that mattered

**Mode vocabulary.** `skill/reference/` names distinct review stances —
`audit`, `critique`, `critique-rubric`, `craft-floor`, `polish`, `harden`,
`distill`, `clarify`, `colorize`, `bolder`, `delight`, and others — each with
its own emphasis and its own idea of what a verdict means. Our judge had a
single stance. A reviewer asking for a craft-floor judgement and a reviewer
asking for a distillation pass were getting the same report.

*Absorbed* as judge modes in `src/judge.js`: six stances (`audit`, `critique`,
`craft-floor`, `polish`, `harden`, `distill`) that change which checklist
section leads, the internal ordering, the per-severity objection weights, and
the REVIEW threshold. The underlying scan is untouched — a mode is a lens over
identical evidence, so `scan` output is byte-identical across all of them and
a flagged floor item still REFUSEs in every stance. Wording is ours.

### Deliberately not absorbed

- **The Rust engine** (`crates/`) — a browsing/critique platform, not a
  deterministic checker. Porting it would add a build toolchain and a
  network dependency to a zero-dependency product.
- **The Pro/account lease subsystem** (`crates/account/**`, including signed
  release-lease verification). Not read for behaviour, not copied, not
  bypassed. Our product has no entitlement system, and copying a lease
  verifier without its signing infrastructure would be security theatre.
- **Its `NOTICE.md` scope** — DuckDuckGo autoconsent rules under MPL-2.0 and
  the Albert Sans / Alumni Sans fonts under SIL OFL 1.1. Carrying MPL-2.0 into
  this tree would add obligations we do not need for a linter.
- **The plugin mirrors for each tool** — generated distributions of the same
  skill content; the content is what matters, and we write our own.
- **Platform reference docs** (`ios.md`, `android.md`) — native-platform design
  guidance; our product reviews web pages and markup.

## 2. petergyang/no-ai-slop — MIT

Small and stable (14 files, last commit 2026-09-02). The writing-tell taxonomy
was already absorbed in v1.4.x.

### Gaps that mattered

**Evaluation framing.** `skills/no-ai-slop/eval.md` describes how to judge the
quality of a de-slopping pass rather than the presence of individual tells: a
pass that removes every flagged phrase while flattening the writer's voice has
failed, and a pass that leaves a stock phrase in a distinctive sentence has
succeeded.

Our bench scored precision and recall over flagged patterns only, so it could
not express that distinction at all.

*Absorbed* as a `voice-preserved` eval family in `bench/eval.js`: five topics,
each written twice — once as human prose that keeps a real voice and concrete
specifics (three of the five still contain a genuine stock phrase), and once
in flat machine register. Positives 5/5 clean, negatives 5/5 flagged, family
F1 1.000 at 0.0% false-positive, so the product-level FP gate still holds.

## 3. hardikpandya/stop-slop — MIT

Seven files, last commit 2026-03-17. Phrase and structure categories were
absorbed in v1.4.x. `references/examples.md` carries before/after contrast
pairs for the categories the skill already defines.

*Absorbed as fixtures only* — contrast pairs inform the bench corpus shape. No
new category was needed, so nothing was added to the detection corpus from
this project in v1.5.0.

## 4. yetone/kill-ai-slop — Apache-2.0

39 files: a `skill/` tree, a demo website, and `skill/scripts/scan.mjs` (22 KB).

### Gaps that mattered

**Coverage and suppression.** `scan.mjs` can report which rules ran, and can
silence a specific finding on purpose. Our engine had neither, which produced
two real problems:

1. A page scoring zero because every rule ran and none fired looked identical
   to a page scoring zero because the corpus had nothing applicable for its
   input. Same number, opposite meanings.
2. A legitimate hit — a guide quoting a bad sentence as an example, a legal
   page whose underline styling is a WCAG 1.4.1 link affordance — could only
   be "fixed" by degrading the page.

*Absorbed* into `src/scanner.js` (v1.5.0):

- **Coverage report** — evaluated / fired / silent rule ids plus per-category
  totals, surfaced on every scan.
- **Suppression directives** — `slop-ignore-next-line: <rule-id> — <reason>`.
  A suppressed finding is never dropped: it stays in `matches` flagged
  `suppressed: true` with its reason and is excluded only from the score. A
  directive with no reason suppresses nothing, and unreasoned directives are
  reported as invalid.

Two defects in this feature were found by dogfooding it on our own marketing
pages and are fixed with tests in `test/suppression.test.js`: a directive
fired the rule it named (the reason text contains the trigger word, so it
minted a phantom unsuppressed hit), and a directive inside a CSS comment
recorded the comment terminator as part of its reason.

### Deliberately not absorbed

- **The demo website and its assets** — a showcase, not a component.
- **`scripts/rules.ru.mjs`** — we ship our own Russian corpus, written from
  knowledge of the language.

## 5. Nutlope/hallmark — MIT

860 files: a `skills/hallmark/` tree with its own LICENSE, a 627-file `site/`,
an `eval/` toolkit, and `skills/hallmark/references/` carrying `gates.md`
(39 KB), 21 macrostructure documents, 50 theme packages, and craft references.

### Gaps that mattered

**Page-shape vocabulary.** Hallmark names the macrostructures a page can take —
bento grid, stat-led, manifesto, long document, letter, catalogue, index-first,
split studio, feature stack, quote-led, workbench, conversational FAQ, marquee
hero, narrative workflow, and more. Our rendered tier could judge elements but
had no way to say what shape it was looking at, so "this page is a uniform card
grid" was expressible only as a pile of per-card findings.

*Absorbed* as macrostructure detection in `src/render-checks.js`: fourteen
shapes inferred from structural signals only — section count, card-grid
regularity, heading density, media ratio, words per section, column geometry.
It is **descriptive evidence, never a violation**: it adds no points and emits
no finding, and returns `unknown` below three visible elements rather than
guessing. Every shape is pinned by a fixture that must classify as itself.

The mode and shape vocabulary also landed in `docs/design-review-guide.md`, in
our own words.

### Deliberately not absorbed

- **The 50 theme packages** — creative direction with bundled imagery. The
  catalog stays a human guide (`docs/design-review-guide.md`); a deterministic
  scanner should never auto-apply a theme.
- **The `eval/` toolkit** — a screenshot-matrix generator driving multiple
  models and a 627-file site. It needs network, credentials and a browser
  farm; our eval stays deterministic and offline.
- **`gates.md` in full** — the 39 KB craft gate is largely rendered-geometry
  judgement. The machine-checkable subset is already in our rendered tier;
  the rest is human review, which is what the judge checklist is for.
- **The site assets and photography.**

---

## What this diff does not claim

Every absorbed item is re-expressed in Lazynext's own words and code. No source
file from any of the five projects is present in this repository, and
`npm run verbatim-audit` fails the build on any run of 14 or more identical
words against an upstream prose file. The banned-word and banned-phrase lists
are factual vocabularies (ordinary words and stock phrases), labelled as such
in `ATTRIBUTIONS.md`, not creative prose.

Measured status at the time of writing: **CLEAN**.
