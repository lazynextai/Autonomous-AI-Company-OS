# Accessibility-checker licence decision — 2026-12-12

Anchor: `license-decision-2026-12-12`

Earlier the same day (~23:11–23:20 IST) this note recorded a hold: no
founder MIT authorization was on file, so no LICENSE was added.

**Founder choice (later 2026-12-12):** add a real MIT LICENSE to
`lazynextai/accessibility-checker` so the existing npm MIT claim is true.

## Decision

**Add MIT.** Copyright: UNITED GLOBAL VENTURES PRIVATE LIMITED, year 2026.

LICENSE URL:
https://github.com/lazynextai/accessibility-checker/blob/main/LICENSE

Raw text:
https://raw.githubusercontent.com/lazynextai/accessibility-checker/main/LICENSE

Product commit on `main`:
https://github.com/lazynextai/accessibility-checker/commit/4a0b5dcd940d448156dc57688f68a56fdb5a3281

Live check after the push: raw LICENSE returns HTTP 200 and the standard
MIT text; GitHub `license` is `MIT`; blob page returns HTTP 200.

The product README had no source-available claim, so it was left unchanged.
Protected files were not touched. `package.json` was not edited. npm was
**not** republished (`@lazynext/accessibility-checker@1.0.0` remains the
registry version, last modified 2026-10-08T09:31:54.037Z, license field MIT).

## What was searched (pre-choice hold)

| Source | Result at hold time |
| --- | --- |
| `AGENTS.md` | No MIT authorization for the accessibility checker |
| `docs/` including founder briefings, watch calendar, backlinks note | No founder MIT authorization for this product. `docs/ops/backlinks-2026-12-11.md` records the mismatch and left the licence undecided |
| `ai-slop-checker/LICENSE` and `ai-slop-checker/docs/PRODUCT-STATE-2026-11-19.md` | Founder authorized MIT for the **AI Slop Checker** on 2026-11-19. That authorization is product-specific and did not transfer by itself |
| Git history on this monorepo | `dc6ee9f` pins the claim that the a11y repo had no LICENSE and npm said MIT |
| Product checkout `products/accessibility-checker` | At hold time, no `LICENSE` in HEAD. Root `package.json` is `private: true` with **no** `license` field. `sdk/js/package.json` declares `"license": "MIT"` |
| GitHub `lazynextai/accessibility-checker` | At hold time: Contents API for `LICENSE` → **404**. Repo `license` → **null**. Raw `LICENSE` → 404 |
| npm `@lazynext/accessibility-checker@1.0.0` | Registry `license` field **MIT**. Public npm page sidebar: License MIT. Package has no README |
| Mailbox search | Gmail MCP returned unrelated inbox traffic for MIT/LICENSE queries; the hold found no founder MIT authorization in repo docs or git |

## Live state after the founder choice

| Surface | Live state after LICENSE push |
| --- | --- |
| GitHub repo LICENSE | present, MIT |
| GitHub `license` | `MIT` |
| npm `@lazynext/accessibility-checker` | MIT label on 1.0.0 (unchanged; not republished) |
| Product root `package.json` | no license field (protected; not edited) |
| SDK `sdk/js/package.json` | MIT label |

## Not done

- No npm republish
- No `package.json` edit (protected)
- No README edit (no source-available sentence to correct)
- Directory listings that still say source-available were not rewritten in this step
