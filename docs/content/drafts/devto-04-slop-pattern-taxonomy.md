---
title: "279 writing patterns, 27 categories: what our slop checker flags that an editor might miss"
published: false
description: "We published the full pattern corpus behind the Lazynext AI Slop Checker. The real category counts, read straight from the published corpus, and what each one catches."
tags:
  - ai
  - writing
  - copywriting
  - editing
---

An editor reading generated copy will catch the obvious tells by ear. What an editor is worse at is counting. A piece can carry three banned words, four throat-clearing openers, and an em dash in nearly every sentence, and a tired reader will feel that it reads like AI without being able to name which sentence is the problem.

The [Lazynext AI Slop Checker](https://slop.lazynext.com) is a deterministic scanner built to do the counting. It ships 279 patterns across 27 categories, and the full corpus is published in the repository at `ai-slop-checker/data/slop-patterns.js`. This post walks through those categories and what each one is for, using the counts read straight from the file.

## Reading the corpus

The corpus is plain data. Every pattern carries an id, a category, a severity, a match definition, a human description, and a fix. Loading it in Node and counting by category gives the shape of the rule set:

```bash
cd ai-slop-checker
node -e '
const p = require("./data/slop-patterns.js");
const arr = Array.isArray(p) ? p : (p.patterns || p.rules);
const cats = {};
for (const r of arr) cats[r.category] = (cats[r.category] || 0) + 1;
console.log("patterns:", arr.length, "categories:", Object.keys(cats).length);
'
```

That prints `patterns: 279 categories: 27`. The categories split into two families: 21 text categories for prose tells, and 6 design categories for default visual tics.

## The text categories, largest first

| Category | Patterns | What it catches |
|---|---:|---|
| `word-ban` | 36 | Vocabulary that has drifted into AI-dialect: an investigative verb that every model reached for at once, an adjective promising effortlessness, a compound noun for "big improvement". |
| `filler-phrases` | 25 | Phrases that burn words announcing a point instead of making it: a preamble about the state of the world, a declaration that something is worth noting. |
| `meta-commentary` | 24 | Sentences that talk about the writing rather than the subject. |
| `business-jargon` | 20 | Management-speak that flattens meaning. |
| `throat-clearing` | 15 | Openings that spend a full sentence before saying anything. |
| `adverb-overuse` | 15 | Empty adverbs doing the work a stronger verb should do. |
| `false-agency` | 10 | Prose that assigns intent to objects or to nobody in particular. |
| `binary-contrast` | 9 | The "not X, but Y" shape that promises a contrast the sentence does not earn. |
| `importance-puffery` | 7 | Claims that something is significant without saying why. |
| `weasel-attribution` | 7 | Appeals to experts or conventional wisdom with no source. |
| `faux-insight` | 7 | Setups that promise an insight the sentence does not deliver. |
| `summary-recap` | 7 | Endings that restate what the piece already said. |
| `fake-strong-verb` | 6 | Verbs that sound decisive and commit to nothing. |
| `rhetorical-setup` | 6 | Question-or-frame openings that stall before the point. |
| `superficial-analysis` | 6 | Gerund clauses that gesture at depth without providing it. |
| `vague-declarative` | 6 | Confident sentences that name no specifics. |
| `passive-voice` | 6 | Constructions that hide who did what. |
| `dramatic-fragment` | 4 | Fragments used for emphasis rather than rhythm. |
| `negative-listing` | 2 | The paired "not only this, but also that" construction. |
| `colon-reveal` | 1 | The "X: here is the thing" construction. |
| `em-dash` | 1 | One aggregator that counts clusters, not individual dashes. |

Two categories work differently from the rest. `em-dash` is a single pattern that aggregates: it does not judge any one dash, it counts how many sentences in a row are set off by one. `word-ban`, at 36 patterns, is the largest bucket because vocabulary drift is the fastest-moving signal. A word that read as neutral two years ago now reads as a model filling a slot, so that category grows with every revision of the corpus.

## The design categories

The remaining six cover visual tells rather than prose, and they run over markup and CSS rather than text:

| Category | Patterns | What it catches |
|---|---:|---|
| `design-component` | 15 | The same component shapes every generated page reaches for. |
| `design-copy` | 12 | Default copy tics in headings and UI strings. |
| `design-layout` | 10 | Layout defaults: the bento grid, the stat row, numbered section markers. |
| `design-color` | 9 | Indigo-to-violet gradients, warm cozy palettes, the default semantic rainbow. |
| `design-type` | 9 | Flat type hierarchies, oversized display headlines, a kicker over every heading. |
| `design-motion` | 4 | Springy hovers, marquees, and other default-motion tics. |

The design tier is rougher than the text rules and we say so on the site. A gradient alone proves nothing, so treat this tier as a heuristic over markup and computed styles rather than a verdict.

## What the scanner deliberately does not do

It scores mechanics, not meaning. A piece can come back with a clean score and still be wrong, and a pattern matcher cannot tell you whether an argument holds. The rewrite suggestions are conservative on purpose: whole-word synonym swaps and safe phrase deletions, never invented sentences. There is an auto-rewriter in the package if you want a starting point, and its output is labeled as a draft to review rather than an edit to accept.

The rule set is published as data so you can read every pattern and disagree with individual ones. That is the point. If you are going to tell people their writing reads like AI, you should be willing to show where your standards came from.

## Running it yourself

The scanner has no runtime dependencies and runs locally:

```bash
npm i @lazynext/ai-slop-checker
node node_modules/@lazynext/ai-slop-checker/api/cli.js --file your-draft.md
```

A file scoring 9 or below gets a `clean` verdict. The same engine is hosted at [slop.lazynext.com](https://slop.lazynext.com), which also exposes the corpus at `GET /rules` and the same tools over MCP at `POST /mcp`.

The corpus lives in [the `ai-slop-checker/` directory of our main repo](https://github.com/lazynextai/Autonomous-AI-Company-OS) and is on [npm as `@lazynext/ai-slop-checker`](https://www.npmjs.com/package/@lazynext/ai-slop-checker).
