# Accessibility-checker licence decision — 2026-12-12

Anchor: `license-decision-2026-12-12`

Checked ~23:11–23:20 IST. Read-only on the product repo. No LICENSE file
was added. npm was not republished. Protected files were not touched.

## Decision

**Do not add a LICENSE to `lazynextai/accessibility-checker`.** No prior
founder authorization exists that this product is MIT. Adding a licence is
a business/legal call, and this run did not find that call on file.

The 2026-12-11 note already said the same thing: do not widen an MIT claim
to the accessibility checker until a real LICENSE is added **and** the
founder confirms that is the intended licence
(`docs/ops/backlinks-2026-12-11.md`).

## What was searched

| Source | Result |
| --- | --- |
| `AGENTS.md` | No MIT authorization for the accessibility checker |
| `docs/` including founder briefings, watch calendar, backlinks note | No founder MIT authorization for this product. `docs/ops/backlinks-2026-12-11.md` records the mismatch and leaves the licence undecided |
| `ai-slop-checker/LICENSE` and `ai-slop-checker/docs/PRODUCT-STATE-2026-11-19.md` | Founder authorized MIT for the **AI Slop Checker** on 2026-11-19. That authorization is product-specific and does not transfer |
| Git history on this monorepo | `dc6ee9f` pins the claim that the a11y repo has no LICENSE and npm says MIT. No commit records a founder MIT call for the checker |
| Product checkout `products/accessibility-checker` | No `LICENSE` in HEAD. Root `package.json` is `private: true` with **no** `license` field. `sdk/js/package.json` declares `"license": "MIT"` |
| GitHub `lazynextai/accessibility-checker` | Contents API for `LICENSE` → **404**. Repo `license` → **null**. Browser: “The main branch of accessibility-checker does not contain the path LICENSE.” Raw `LICENSE` → 404 |
| npm `@lazynext/accessibility-checker@1.0.0` | Registry `license` field **MIT**. Public npm page sidebar: License MIT. Package has no README |
| Mailbox search | Gmail MCP returned unrelated inbox traffic for MIT/LICENSE queries; no founder MIT authorization for this product turned up in repo docs or git |

## Live mismatch, unchanged

| Surface | Live state 2026-12-12 |
| --- | --- |
| GitHub repo LICENSE | absent |
| GitHub `license` | `null` |
| npm `@lazynext/accessibility-checker` | MIT label on 1.0.0 |
| Product root `package.json` | no license field |
| SDK `sdk/js/package.json` | MIT label |

The npm MIT label is a published metadata field. It is not a LICENSE file
and it is not a founder authorization. Listings stay on the conservative
wording: source-available, not open source, until the founder names a
licence for this product.

## Not done

- No LICENSE added in the product repo (worktree or otherwise)
- No npm republish
- No `package.json` edit (protected)
- No claim that the accessibility checker is MIT
