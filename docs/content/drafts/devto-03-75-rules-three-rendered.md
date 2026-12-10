---
title: "75 rules, and the three WCAG failures a static scan cannot see"
published: false
description: "We published our full ruleset as JSON. Here is what the 75 checks cover, and the three rendered-pass rules that catch breakage no markup linter will find."
tags:
  - accessibility
  - wcag
  - webdev
  - frontend
---

Most accessibility checkers ship a rules list and a promise. The list is short and the promise is large. We went the other way: the full ruleset behind [Lazynext Accessibility Checker](https://checker.lazynext.com) is published as JSON at [`GET /rules`](https://checker.lazynext.com/rules), so you can read every rule id, its WCAG level, and whether it runs statically or in a real browser before you scan anything.

This post walks through what those 75 rules cover, then names the three that catch failures a markup linter structurally cannot. Every rule id below is copied from the live manifest, not from memory.

## What the manifest says

Fetching the ruleset is one call:

```bash
curl -s https://checker.lazynext.com/rules | jq '.count'
```

As of this writing it returns `75`. Each rule carries six fields: `rule` (the id), `name`, `level`, `wcag` (the WCAG version that criterion first appeared in), `how` (the pass it runs in), and `detects` (a plain-language description of the failure). Tallying `how` across the manifest gives **55 static rules, 16 rendered rules, and 4 cross-page rules**. By conformance level it is 31 at Level A, 22 at AA, 21 at AAA, and 1 best-practice rule with no published success criterion.

The split matters. A static rule reads your markup as text. A rendered rule drives a real browser, presses keys, and reads computed styles. The four cross-page rules only fire when you scan more than one page, because they check consistency across a site rather than correctness on a single page.

## Three rules that need a browser

These are the checks we built the rendered pass for. None of them can be answered by reading markup.

### 1. `wcag-2.1.2`: No Keyboard Trap

The manifest describes it as: "Tab-swallowing keydown handlers, undismissable dialogs, focus stall/cycle in a real adaptive-depth Tab trace (up to 64 presses), Escape ignored inside dialogs, Shift+Tab backward stalls/cycles, click-opened dialogs with no keyboard exit."

A trap is a modal that takes focus and never returns it, or a widget where Tab cycles through a subset of controls and you cannot leave. In the markup these look like ordinary event handlers. The only way to detect the trap is to open the page, press Tab, and watch where focus goes. The checker presses up to 64 times, then presses Shift+Tab, then tries Escape on any open dialog. If focus stalls on the same small set of elements, or a dialog refuses to close, that is a Level A failure.

### 2. `wcag-2.4.13`: Focus Appearance

The manifest description: "focus indicator absent or below size/contrast thresholds in the live trace."

This is a WCAG 2.2 criterion, and it is where design systems most often fail. The classic case is a custom button with `outline: none` and no replacement. The related static rule `wcag-2.4.7` (Focus Visible) catches the missing outline in the stylesheet. What it cannot catch is a focus ring that technically exists but is too thin or too low-contrast to see. The rendered pass follows the live focus trace and measures the indicator's size and contrast against the surrounding pixels.

### 3. `wcag-1.4.11`: Non-text Contrast

The manifest description: "control boundaries/states below 3:1 against adjacent colors."

Text contrast gets all the attention. WCAG 1.4.11 applies to the parts of a control that are not text: its border, its fill, its state indicator. A 2.4:1 border on a dark input, or an icon button whose fill barely differs from the page background, is a failure at Level AA. You cannot compute this from markup because the color lives in CSS and the "adjacent color" depends on what is rendered behind the control.

## Three rules that cover the other half

The rendered pass is not the whole story. A few static rules catch the failures that show up on nearly every page we scan, and they run fast enough to put in a pull-request check.

- **`wcag-1.1.1` (Non-text Content):** images, areas, image inputs, embeds, SVG, canvas, and objects missing `alt`, `title`, or fallback text. Level A.
- **`wcag-1.3.1` (Info and Relationships):** heading skips, pages with no `<h1>` or no headings at all, missing `<main>` landmark, stray list items, `<fieldset>` without `<legend>`, tables without `<th>`. Level A.
- **`wcag-4.1.2` (Name, Role, Value):** icon-only controls with no accessible name, iframes without titles, invalid `aria-*` names, `aria-hidden` on the body or on focusable content. Level A.

`wcag-1.3.1` is the one that fires on the simplest possible page. A bare page with no headings and no `<main>` produces two separate findings under this rule, and adding a single `<h1>` and a `<main>` clears both.

## Try it on a page you control

The free tier is three scans a day per IP, no account needed. A scan returns a score and a list of findings, each tagged with the rule id above:

```bash
curl -s https://checker.lazynext.com/scan \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com"}' | jq '.issues[] | {rule, message}'
```

If you only want to see what will be checked before you spend a scan, the rules list is public:

```bash
curl -s https://checker.lazynext.com/rules | jq '.rules[] | select(.how == "rendered") | .rule'
```

That prints the 16 rendered-pass rule ids. The same engine is also available over MCP at `https://checker.lazynext.com/mcp`, with tools `scan_url`, `scan_html`, `get_report`, and `list_rules`, if you would rather wire it into an editor or an agent than call it from curl.

## The line we keep restating

75 rules is a bounded, published set, not full WCAG coverage. A scanner cannot tell you whether alt text is meaningful, whether a complex layout reads in a sensible order for a screen-reader user, or whether a focus trap is escapable with assistive technology rather than a plain keyboard. What it does well is the mechanical half: the checks that fail the same way every time and that a person forgets to re-verify after a refactor. We publish the list so you can see exactly which half you are getting.

The ruleset lives at [checker.lazynext.com/rules](https://checker.lazynext.com/rules). The full API contract is an [OpenAPI 3.1 document](https://api.lazynext.com/openapi.json) with 21 paths.
