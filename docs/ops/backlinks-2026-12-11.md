# Backlinks / directory submissions — 2026-12-11

**Operator:** agent (Grok Build subagent), founder-authorized backlink push.
**Goal:** raise `site:lazynext.com` indexation and referral traffic via free, Google-indexed
directories. Constraint recap honoured: **never pay**, **never submit personal ID**, **no dupes**
against AGENTS.md history, quality > spray (cap 5).

## Products used (verified live pre-submit)

| Product | Live URL | MCP | Licence (verified) | Notes |
| --- | --- | --- | --- | --- |
| Accessibility Checker | https://checker.lazynext.com | `POST /mcp` → scan_url/scan_html/get_report/list_rules (200) | **Source-available, NOT open source** — no LICENSE file in `Lazynext-AI/accessibility-checker`, GitHub API `license: null` | 75 rules, free 3 scans/day/IP; npm `@lazynext/accessibility-checker@1.0.0` (MIT label on npm but repo ships no LICENSE — treated conservatively) |
| AI Slop Checker | https://slop.lazynext.com | `POST /mcp` → 7 tools (200) | **MIT** (`ai-slop-checker/LICENSE`, copyright UNITED GLOBAL VENTURES PRIVATE LIMITED) | npm `@lazynext/ai-slop-checker@1.5.0`; no standalone public GitHub repo — linked to npm page instead |

**Licence discipline applied:** entries for the accessibility checker say "Source available, not open
source"; entries for the slop checker say "Open source (MIT)". No Apache/MIT claim made for a11y.

## Submissions made (3 of 5 cap)

| # | Target | Free/paid | Action | URL | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | `lukeslp/awesome-accessibility` → *Testing engines and CI* (124★, awesome-list) | Free (GitHub PR) | Forked `lazynextai/awesome-accessibility`, added `@lazynext/accessibility-checker` entry alphabetically in *Testing engines and CI*, honest free-tier + source-available wording | https://github.com/lukeslp/awesome-accessibility/pull/227 | OPEN, awaiting maintainer review |
| 2 | `lukeslp/awesome-accessibility` → *AI tools for builders* | Free (GitHub PR) | Same fork, separate branch, added **AI Slop Checker** entry (MIT, hosted + MCP), placed after squirrelscan | https://github.com/lukeslp/awesome-accessibility/pull/228 | OPEN, awaiting review |
| 3 | `ai-for-developers/awesome-ai-coding-tools` → *Testing and QA* (2.3k★) | Free (GitHub PR) | Forked, added **AI Slop Checker** at end of *Testing and QA* per their `**[Name](url)** – desc` format | https://github.com/ai-for-developers/awesome-ai-coding-tools/pull/1693 | OPEN, awaiting review |

All three: work done in isolated `/tmp` clones, **never** touched the shared Lazynext checkout
(no `checkout`/`pull`/`reset` of shared tree). Branches: `add-lazynext-checker`,
`add-lazynext-slop-checker`, `add-lazynext-ai-slop-checker` on the `lazynextai` forks.

## Deliberately skipped (and why)

| Target | Why skipped |
| --- | --- |
| `punkpeye/awesome-mcp-servers` (99k★) and `punkpeye/awesome-remote-mcp-servers` (5.3k★) | CONTRIBUTING requires a **Glama connector listing + a badge embedded on our website**. Our CSP blocks external badge images/scripts; embedding requires loosening CSP first (a deliberate change, not a free-PR move). Both remote-URL lists also require installability/backlink we can't satisfy cleanly today. |
| `mcp.so` | AGENTS.md: only publishing path is the **paid $39 card**; free route parked unsubmitted. No payment authorized. |
| Smithery / apis.io (**slop checker specifically**) | AGENTS.md standing rule: slop "is **not** on Smithery or apis.io (known gap … **do not submit without founder authorization**)." Respected the rail. |
| mcpservers.org | Both listings already **APPROVED and LIVE** (a11y + slop) per `docs/ops/mcpservers-a11y-submit-2026-11-26.md`. No dupe. |
| Glama | Requires connector listing setup (account/console work) beyond a free PR; also badge-embed prerequisite overlaps the CSP issue above. |
| PulseMCP | AGENTS.md: submissions paused. |
| AlternativeTo / directree / W3C WAI list / SaaSHub / Product Hunt / Uneed / BetaList / DevHunt / Microlaunch | All already claimed or pending per AGENTS.md — no dupes. |
| mcp-get.com | Public registry site but submit flow resolves to GitHub and the registry is not clearly Google-indexed for our target keywords; lower confidence than the awesome-lists already actioned. Left for a later pass. |
| Paid "featured"/"review faster" options anywhere | Standing rule: never pay. |

## Follow-up (not blocking)

- Watch the three PRs for maintainer comments; reply promptly, do not re-open duplicates if
  merged.
- If a maintainer asks for a Glama badge to merge a punkpeye PR later, that is a separate CSP
  decision for the founder, not a blocker to these three.
- a11y repo has no `LICENSE` file while npm labels it MIT — flag to founder: either add a real
  MIT LICENSE to `Lazynext-AI/accessibility-checker` (then we can claim open source) or keep the
  source-available wording used here.
