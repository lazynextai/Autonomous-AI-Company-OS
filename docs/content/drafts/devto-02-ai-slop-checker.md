---
title: We wrote a checker for AI slop, then ran it on our own marketing site
published: true
tags:
  - ai
  - writing
  - copywriting
  - webdev
description: A deterministic scanner for AI writing tells, with a published pattern list and five named sources. Here is what it flags, what it cannot judge, and how it handled our own blog.
---

<!-- PUBLISHED https://dev.to/lazynext/we-wrote-a-checker-for-ai-slop-then-ran-it-on-our-own-marketing-site-32e9 -->

AI-generated copy has picked up a recognizable accent. Certain words show up again and again. Sentences have a particular rhythm. Openings clear their throat before saying anything. Reviews of AI writing tools mention these patterns constantly, and most reviewers judge them by reading and reacting.

We wanted a faster and more repeatable way to catch them, so we built one and published it: the [Lazynext AI Slop Checker](https://slop.lazynext.com). It is a deterministic scanner with a published pattern list and named sources. This post covers what it flags, what it cannot judge, and what happened when we pointed it at our own writing.

## Deterministic, not a model

The scanner is a rules engine. It runs locally with no runtime dependencies and makes no network calls. It matches a published pattern list against the text and reports which rule fired and where. That has two consequences worth naming.

First, it is consistent. The same input produces the same output on every run, so you can wire it into CI and block a regression. Our own pipeline does exactly that: it gates campaign sends, the marketing agents that draft posts, and the site build. A page that gets worse against a committed baseline fails the gate.

Second, it judges mechanics, not meaning. It will flag a banned word, an overused em dash, or a throat-clearing opener. It will not tell you whether an argument is correct or a claim is true. We are explicit about that rather than implying otherwise.

## Open about where the patterns come from

The pattern list is public and its sources are named in the repository. Five of them are credited in the project's notice and attributions files: `no-ai-slop`, `stop-slop`, `impeccable`, `hallmark`, and `kill-ai-slop`. We merged the ideas behind those projects, wrote our own rule set on top, and documented exactly which upstream contributed what. A `scripts/verbatim-audit.mjs` check runs in CI to confirm nothing was copied verbatim past the licensed allowance.

That attribution matters to us for a practical reason. If you are going to tell people their writing is bad, you should be willing to show where your standards came from and let them read the list and disagree with individual rules.

## What it flags

The rule set covers 21 categories of writing tells. The full list is published in the repository, so you can read every pattern and disagree with individual ones. A sample of the categories:

- **Banned AI vocabulary.** A word list of terms that signal generated drafting more often than they carry meaning. When the checker flags one, it offers a measurable replacement: instead of a vague assurance, give the number or the property you measured.
- **Empty filler phrases and throat-clearing openers.** Openings that spend a full sentence before saying anything, and connective phrases that add no information.
- **Binary contrasts and colon reveals.** The "It's not X. It's Y." shape and its cousins, which promise an insight the sentence usually does not deliver.
- **Em dash clusters.** Em dashes are fine in moderation. A piece where nearly every sentence is set off by one reads a certain way, and the checker counts them rather than judging any single one.
- **Weasel attribution, importance puffery, false agency, passive voice.** The habits that make prose sound confident while committing to nothing.

The rewrite suggestions are deliberately conservative. Each rule carries a fix and, where it can, a concrete substitute, but the tool never silently rewrites your piece. There is an auto-rewriter in the package for the cases where you want a starting point, and it is labeled as a draft to review, not an edit to accept.

There is a design tier too, for AI-default visual tics: the same purple gradient, the same type scale, the same component shapes. That part is newer and rougher than the text rules.

## Running it on ourselves

A scanner that only points outward is a poor tool, so we turned it on our own site before shipping it. Our blog post about metrics that lied to us scans clean against the gate we use in CI. The marketing pages are held to a committed baseline: any page can improve freely, but a score increase above a small tolerance fails the build.

The drafts for this post were run through the same engine before publication. That is the point of a gate you can run locally: the standard applies to the people who built it too, and it is cheap to check.

## Three lines to try it

Scan a file:

```bash
npm i @lazynext/ai-slop-checker
node node_modules/@lazynext/ai-slop-checker/api/cli.js --file your-draft.md
```

Or point the hosted version at a string:

```bash
curl -s https://slop.lazynext.com/scan \
  -H "Content-Type: application/json" \
  -d '{"text":"Paste the draft you want checked here."}'
```

The hosted version at [slop.lazynext.com](https://slop.lazynext.com) also exposes the same engine over MCP if you want to wire it into an agent. The project lives in [the `ai-slop-checker/` directory of our main repo](https://github.com/lazynextai/Autonomous-AI-Company-OS) and is on [npm as `@lazynext/ai-slop-checker`](https://www.npmjs.com/package/@lazynext/ai-slop-checker).

## The limit we keep restating

This catches tells. It does not catch lies. A piece can be free of banned words and still be wrong, and a human claim about the world is not something a pattern matcher can verify. Use it to keep the mechanics honest so that the argument is the only thing left worth arguing about.
