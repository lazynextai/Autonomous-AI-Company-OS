---
title: Your accessibility fixes keep failing at the end of the sprint. Here's a checker you can run first.
published: true
tags:
  - accessibility
  - webdev
  - frontend
  - testing
description: A free WCAG 2.1/2.2 checker with 75 rules, a rendered-scan mode for focus traps and contrast, and three lines of curl to try it. No account needed for the first three scans a day.
---

<!-- PUBLISHED https://dev.to/lazynext/your-accessibility-fixes-keep-failing-at-the-end-of-the-sprint-heres-a-checker-you-can-run-first-4gcf -->

Contrast, focus order, and heading structure are the three checks that eat the most time at the end of a sprint. You find them late, they touch markup you thought was finished, and the person who wrote the component is usually in a different pull request by then. Automated coverage gets you part of the way, but a lot of teams stop at a linter that catches missing `alt` text and call it done.

That leaves a gap. Missing alt is easy. The failures that block keyboard users and screen-reader users are harder to catch with static rules alone, and they are the ones that show up in an audit report as "cannot be repaired without rework."

We built [Lazynext Accessibility Checker](https://checker.lazynext.com) to sit in that gap. It is a hosted scanner with 75 rules covering WCAG 2.1 and 2.2. It has a static pass and a rendered pass, and the rendered pass is where the interesting checks live. This post explains what it catches, then shows the three curl calls you need to try it.

## What a static pass misses

A static HTML scan reads your markup as text. It can tell you that an image has no `alt`, that a form field has no label, and that a `<div>` is carrying a click handler with no keyboard equivalent. All of that is worth catching.

What it cannot see is what a browser does with your page. A few examples we care about and that our rendered scan targets:

- **Keyboard traps.** A modal that opens, takes focus, and never gives it back when you press Escape. Or a widget where Tab cycles through a subset of controls and you cannot Tab out. These are WCAG 2.1.2 and 2.4.3 failures and they are invisible in the markup.
- **Focus visibility.** A custom control with `outline: none` and no replacement indicator. WCAG 2.4.13 now covers this and most design systems get it wrong on at least one component.
- **Non-text contrast.** A 2.4:1 border on a dark input, or an icon button whose fill barely differs from the background. WCAG 1.4.11 applies to control boundaries, not only text.
- **Content clipped by text-spacing overrides.** WCAG 1.4.12 lets users inject spacing without breaking layout. If your labels wrap inside fixed-width containers, that is a real defect.

The rendered pass drives a real browser, presses Tab, presses Escape, and reads computed styles. It is slower than the static pass, so we keep the two separate and report them as different sets of findings.

## 75 rules, and an honest line about coverage

The full ruleset is [published as JSON](https://checker.lazynext.com/rules), including which WCAG level each rule targets and whether it runs statically or in the rendered pass. We also have a best-practice rule tier for real problems with no published success criterion.

We do not claim full WCAG coverage. Automated tools catch a subset of failures; manual testing is still required for things like meaningful alt text, logical reading order in complex layouts, and whether a focus trap can be escaped by a screen-reader user. What a scanner is good at is the mechanical, repeatable half: the checks that fail the same way every time and that a human forgets to re-verify after a refactor. That is the half we automate, and we say so on the site rather than promising conformance.

## Three lines of curl

You do not need an account to try it. The free tier is three scans a day per IP.

Scan a URL and get a scored report:

```bash
curl -s https://checker.lazynext.com/scan \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com"}'
```

List the ruleset if you want to know what will be checked before you scan:

```bash
curl -s https://checker.lazynext.com/rules
```

The full API contract is an [OpenAPI 3.1 document](https://api.lazynext.com/openapi.json) with 21 paths. For an agent or an editor extension, the same engine is available over MCP at `https://checker.lazynext.com/mcp`, with four tools: `scan_url`, `scan_html`, `get_report`, and `list_rules`.

Paid plans raise the scan quota and add site-wide crawling. The three-a-day free tier is enough to test the tool on a handful of real pages and decide whether the findings are useful to you.

## Where we think this fits

Not as a compliance checkbox. A scanner does not make a site accessible, and a green score on a shallow page proves very little. It fits as the fast feedback loop in front of the slow parts: run it on a branch before review, catch the mechanical failures while the code is still in your head, and spend the manual effort on the parts a machine cannot judge.

If you want to try it, start at [checker.lazynext.com](https://checker.lazynext.com). Paste a URL, or point curl at it. The rules list is public, so you can see exactly what you are agreeing to before you scan anything.
