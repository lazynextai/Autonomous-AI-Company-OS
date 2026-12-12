# Remaining leftovers recheck — 2026-12-12 night

Checked ~23:11–23:45 IST after the three leftover calls (licence,
Mastodon, discovery). Licence decision:
`docs/ops/license-decision-2026-12-12.md`. Distribution:
`docs/content/social/distribution-2026-12-12.md`.

No D1 mutations by this run except the two connector-dispatch audit rows
the worker writes on a successful post. No directory resubmits. No
Mastodon mint or appeal mail. No Dodo live/KYC. No checkout/pull/reset.

## Mastodon

Read-only live check:

- `GET https://mstdn.social/api/v1/accounts/lookup?acct=lazynext` → 200,
  id `117365722506104764`, **`suspended: true`**, 0 statuses
- Public profile `https://mstdn.social/@lazynext` → **410**, page title
  “The page you were looking for doesn't exist here anymore.”

Channel stays parked. No second account. No support/appeal mail.

## GSC (read-only, signed-in session already open)

Property `sc-domain:lazynext.com`, Page indexing last update **07/12/2026**:

- Indexed **15**, not indexed **55**
- Apex sitemap `https://lazynext.com/sitemap.xml`: Success, last read
  5 Dec 2026, **8** discovered pages
- Those 8 sitemap URLs are all in the indexed list: `/`, `/pricing`,
  `/docs`, `/status`, `/changelog`, `/legal`, `/accessibility`,
  `/blog/three-times-our-own-metrics-lied-to-us/`
- Also indexed: checker `/` and `/rules`, slop `/` and
  `slop-checker.` `/`, `ai-company.lazynext.com/api/v1/docs`,
  `blog.lazynext.com/` and `/hello-world/`

No re-index request was made.

## Health / queue

- Platform `/health` with internal bearer: `{"ok":true}`
- `cron:last_tick` 2026-12-12T17:40:15Z (~1.4 min at the 17:41Z read)
- Daily gates inside budget: `maint:last_run` / `mon:last_sweep` /
  `billing:last_reconcile` ~09:00Z; `seq:last_run` 00:50Z
- `.health_state.json` all `true`
- Hosts (UA `curl/8.7`): apex 200; www 301; marketing 301; checker `/`
  and `/health` 200; api `/` and `/health` 200; slop `/health` 200 on
  both hosts (`version 1.5.0`); penpot 200; mattermost 200; listmonk 200;
  dashboard 307 → `/login`; status 301; blog 301; postiz `/` 307 `/auth`;
  **postiz `/api/` 200 `App is running!`**; `/api/user/self` 401
- Fleet: **one** process, pid **52427**, parent 1, launchd
  `com.lazynext.fleet`. Last 200 durable log lines: 0 error/warn
- `task_log`: 0 `pending`, 0 `in_progress`
- Connectors: 41/45 present; absent linkedin, tiktok, snapchat, viber
  (Mastodon still reads present and cannot dispatch)
- `config:decision_enforce` = `approval`

## Waiting queues (read-only)

- lukeslp/awesome-accessibility
  [#227](https://github.com/lukeslp/awesome-accessibility/pull/227) /
  [#228](https://github.com/lukeslp/awesome-accessibility/pull/228): OPEN,
  0 comments, 0 reviews, MERGEABLE / UNSTABLE, updated 2026-12-10
- ai-for-developers/awesome-ai-coding-tools
  [#1693](https://github.com/ai-for-developers/awesome-ai-coding-tools/pull/1693):
  OPEN, 0 comments, 0 reviews, CLEAN, updated 2026-12-10
- W3C [#1459](https://github.com/w3c/wai-evaluation-tools-list/pull/1459):
  OPEN, not merged, same 2 comments, updated 2026-11-04
- mcp.so [#6529](https://github.com/chatmcp/mcpso/issues/6529): OPEN,
  still only our 2026-12-10 follow-up
- Product repo open PRs: **0**

## Still blocked

- Accessibility-checker licence: founder decision required before any
  LICENSE file
- Mastodon: instance suspension
- Directory queues: waiting on maintainers; no resubmit, no pay
- LinkedIn / TikTok / Snapchat / Viber: parked identity or partner gates
