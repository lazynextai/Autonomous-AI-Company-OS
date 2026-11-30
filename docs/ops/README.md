
## 2026-11-29 — v1.5.0 and brand kit DEPLOYED (founder-authorized, full authority)

Merged #143 (dashboard lockfile, audit 3 -> 0) and #142 (v1.5 + brand +
enforcement), then deployed every surface. All checks below are from live
responses, not from the plan.

| Surface | Version / state | Verification |
|---|---|---|
| Worker `lazynext-ai-slop-checker` | `b3d4d9e7` | `/health` -> `version 1.5.0`; custom domain intact (no 522); `/assets/lazynext-logo.jpg` now 404 (3.26 MB asset removed) |
| npm `@lazynext/ai-slop-checker` | **1.5.0** | published public; 61 files |
| Marketing / apex | `f5585cc4` | apex 200 on all 7 pages; www 301->
apex; marketing 301->apex; favicon is the real mark (purple #8B5CF6 count 0); `--accent:#0468F8` live |
| Dashboard `ai-company-dashboard` | `4f30f493` | root 307 -> /login; /login /signup /verify 200; brand icons 200 |
| Platform worker `ai-company-os` | `c16ea7f5` | `/health` `{ok:true}` (bearer); cron fresh (8.1 min); `config:decision_enforce=approval` preserved; copy gate strings verified present in the DEPLOYED bundle (`slop-puffery`, `blocked by copy quality gate`, `campaign.send`) |
| Full health check | **OK** | 45 connectors, 41 credential-present, 4 parked (linkedin/tiktok/snapchat/viber); breaker active; 0 gate blocks |

Notes:
- Dashboard `node_modules` was stale after the #143 merge, so the first build
  hit the Next advisory nudge. `npm install` refreshed it to next 16.4.6 and
  `npm audit` reported 0 vulnerabilities; the rebuild passed with no retry.
- Removed `ai-slop-checker/assets/lazynext-logo.jpg` (3,260,531 bytes) — the
  brand commit had replaced every consumer but left the source in the tree and
  in the uploaded asset bundle. Committed and pushed after the deploy.
- NOT actionable by an agent: the Google Workspace card update (suspension
  **2026-12-02**) and the Cloudflare invoice payment (~2026-12-01). Both need
  the founder's own signed-in session and card/bank-OTP. Verified instead that
  the email infra is sound: MX -> smtp.google.com, Brevo `lazynext.com` and
  `reply.lazynext.com` both `verified:true authenticated:true`. If Workspace
  does suspend, transactional + marketing mail is unaffected (Brevo sends it);
  only mail sent directly to `support@lazynext.com` would stop.

## 2026-11-29 (later) — registry aligned, copy gate proven live

**MCP registry was the last surface still on 1.4.6** while npm and the worker
were on 1.5.0. Published `com.lazynext/ai-slop-checker@1.5.0`; the registry now
lists 1.5.0 as `isLatest` (1.4.4/1.4.5/1.4.6 all `isLatest: false`). npm, the
worker `/health`, and the registry finally agree on one version.

Auth note for next time: `com.lazynext/*` is **DNS-verified**, not
GitHub-verified. `mcp-publisher login github` succeeds on identity but every
publish is refused with `403 ... You have permission to publish:
io.github.lazynextai/*`. Use:
`MCP_PRIVATE_KEY="$MCP_REGISTRY_DNS_KEY" mcp-publisher login dns --domain lazynext.com`
then `mcp-publisher publish` from `ai-slop-checker/`. Binary is
`/tmp/mcp-publisher` (re-download from the registry releases page if gone);
macOS cleans `/tmp`.

**Copy gate proven end-to-end in production** (not just in tests). Created a
throwaway campaign whose body said "Our platform is WCAG 2.1 AA compliant",
approved a decision package for it, then called the send route:

1. Without an approval: `503 blocked by decision gate` — the gate ordering is
   correct, the decision gate runs first.
2. With package approved: `422 blocked by copy quality gate`,
   `rule_ids: ["claim-unsupported-conformance"]`, naming the exact matched text
   and asking for a cited third-party audit.

The audience query and the `brevoSend` were never reached; nothing was sent to
anyone. Both probe artifacts were then removed: campaign 15 deleted from
`email_campaigns` (verified 0 rows) and package 42 set to `voided`.

Worker suite after deploy: 459/459. Fleet running (pid 875). Glama connector
still 200 (it imports the registry hourly, so it picks up 1.5.0 on its own).

## 2026-11-29 (later) — M365 lapse connector audit: 41/45 unchanged, Teams webhook unaffected

The Business Basic trial lapsed 2026-11-25 (auto-renew already off). Audit is
docs-only — no webhook POST, no KV write, no email, no `.env` change.

- **Baseline unchanged.** `GET /api/v1/connectors` = 45 total / 41 `connected:true` / 4 false (linkedin, tiktok, snapchat, viber) — exact match to the pre-lapse ledger; zero connectors flipped.
- **`conn:teams` intact** in KV (296 chars, host suffix `api.powerplatform.com`, byte-identical to `.env` `CONN_TEAMS`). A real GET on the flow path returns 400 `TriggerRequestMethodNotValid` ("expected 'POST' and actual 'GET'") while bogus paths on the same host 404 — trigger present and enabled. This is a liveness probe, not a dispatch test.
- **Nothing can break.** No Graph / Outlook / SharePoint / OneDrive / Planner connector exists in the 45-id library, and no code in `worker/src`, `core/`, `agents/`, `scripts/` or `dashboard/` calls graph.microsoft.com, login.microsoftonline, sharepoint, onedrive or smtp.office365. Teams posting is the webhook, not tenant-authenticated; the weekly digest is `scripts/weekly_digest.py` -> `core/tools/email_tool.py` -> Brevo `api.brevo.com/v3/smtp/email`, also independent.
- **Gate and breaker clear.** `teams` is in `INTERNAL_MESSAGING` (`worker/src/decisions.ts`) -> authority `auto`, so `config:decision_enforce=approval` does not gate it; breaker `enabled=1`, not tripped, 0 dispatch attempts recorded.
- **Env keys are dead config.** `M365_ADMIN_USER`, `M365_ADMIN_PASSWORD`, `M365_TENANT_DOMAIN`, `M365_ORDER_ID`, `MICROSOFT_PASSWORD`, `MICROSOFT_TOTP_SECRET`, `MICROSOFT_RECOVERY_CODE` and `MICROSOFT_ALIAS` have zero code references (only the `.cursor` rules doc) — nothing reads them either way.
- **Entra resolution is not licence proof.** The directory still resolves (`openid-configuration` 200; a bogus tenant returns AADSTS90002); that proves the directory exists, **not** licence or service status.
- **Open and unproven.** Runbook §5 step 2 ("verify Teams dispatch still returns 202") has never been run — the newest teams audit row is id=teams `ok=true status=202` at **2026-10-30T17:30:29Z**, i.e. pre-lapse. Confirming it takes one real POST that posts an actual message to the Teams channel: founder decision, not given.
- **Watch:** Power Automate Premium converts ~**2027-01-28**; cancelling it removes this anonymous trigger (a tenant Teams Webhook V2 cannot be anonymous).

## 2026-11-30 — blog shell noindex: WordPress leftovers closed as a header, not a redirect

`blog.lazynext.com` is a redirect shell (real posts live on the apex, the container has no durable
storage), but several paths bypassed its REDIRECTS map and served **200 with no `x-robots-tag`**:
`/sample-page/`, `/feed/`, `/wp-sitemap.xml` + children, `/comments/feed/`, `/sitemap.xml` — and
`/wp-login.php` + `/category/uncategorized/`, which are functional and so cannot be redirected.

Root cause (`7a20a1c`): the blog's robots.txt is **Cloudflare Managed Content** and carries an early
`User-agent: * / Allow: /` followed by a later `User-agent: * / Disallow: /`. Under **RFC 9309** an
equal-length Allow/Disallow conflict resolves **in favour of Allow**, so Googlebot was permitted to
crawl the whole host. robots.txt could not be relied on, and it must not be "fixed" by editing it.

Fix (`7d75d6d`): `x-robots-tag: noindex, nofollow` on **every container response** (not per-path),
plus redirects for `/feed/`, `/comments/feed/`, `/sitemap.xml`, `/sample-page/` and the whole
`/wp-sitemap` prefix family. Verified live: all probed paths carry the header; `/wp-login.php` and
`/category/uncategorized/` are 200-with-header, the rest 301-with-header. Real content untouched:
`lazynext.com/` 200, `lazynext.com/blog/three-times-our-own-metrics-lied-to-us/` 200,
`checker.lazynext.com/` 200, `slop.lazynext.com/health` 200.

Deploy notes: `wordpress-blog` silently reports "No changes to be made" on the container section
while still uploading the script, and a plain `npx wrangler deploy` once reported no changes with an
edited source file — deploy with `--outdir /tmp/wpbuild` to force a fresh bundle. Versions today:
`d3ebf18b` then `75041b2c`. `blog.lazynext.com` is in `KEEP_WARM` only in `scripts/health_check.py`,
never in the CHECKS set, so these redirects cannot raise health false-alarms.

**Open, founder-gated:** `blog.lazynext.com/wp-sitemap.xml` is still a verified property in Google
Search Console (submitted 2026-11-06). It now 301s, so Google keeps fetching a host it gets nothing
useful from, and the entry keeps advertising blog-host URLs that redirect to the apex. Removing the
sitemap property is a signed-in GSC action and is **not done**.

The 2026-11-29 AWS "Payment issue on your AWS account" mail (thread `1a2220cf90abbe93`) was
**re-assessed 2026-11-30 as PHISHING, not a real bill**: spoofed sender `billing@penpoint.net.au`
and a credential-harvest link to a random S3 object instead of the AWS console. The no-AWS-footprint
finding is the **secondary** corroboration, not the primary reason. **Do not click, do not reply —
delete it.** See the watch-calendar row for full detail.

- **Penpot nginx noindex overrides** — same class of problem: `penpot.lazynext.com` gets
  `X-Robots-Tag: noindex, nofollow` from a replaced shared nginx include (robots.txt loses to the
  Cloudflare Managed `Allow: /`). The stack is not a git repo — copies of the five override files,
  the mounts and the runtime-shadowing trap are in [`penpot-nginx-overrides/`](penpot-nginx-overrides/).

## 2026-11-30 (later) — the apex had **no SPF record at all**; published, DMARC stays `p=none`

**Finding:** `lazynext.com` had exactly four TXT records — two `google-site-verification`, one `v=MCPv1`
ed25519 key, one `brevo-code` — and **none was `v=spf1`**. An earlier ledger note implied the Brevo
deliverability work covered SPF; it did not. It surfaced while triaging the 2026-11-30 spoofed "AWS
payment issue" mail, but that mail came from a **lookalike domain** (`billing@penpoint.net.au`), not
lazynext.com — SPF would not have stopped it. The missing SPF is a separate, real finding about our domain.

**Published** TXT `lazynext.com` = `v=spf1 include:_spf.google.com include:spf.brevo.com ~all`
(ttl 3600, Cloudflare record `6f1776ac1be402a6cc8dfbeb3a264d2e`) with the global key — the scoped
deploy token lacks DNS scope. `~all` is deliberate: softfail unknown senders rather than hard-fail a
sender we have not enumerated. Verified on authoritative DNS + 8.8.8.8 + 1.1.1.1: exactly **one** spf
TXT (two would invalidate both), 2 includes, neither nesting (RFC 7208 max 10) → no permerror risk.
Brevo re-checked: `lazynext.com` + `reply.lazynext.com` still `verified:true authenticated:true`;
DKIM `brevo1`/`brevo2` untouched.

**Covered senders:** Google Workspace (MX -> `smtp.google.com`) and Brevo (transactional + campaign).
Nothing else sends as this domain today — **a new ESP needs its include added or its mail softfails.**
**DMARC deliberately stays `p=none`** (`v=DMARC1; p=none; rua=mailto:rua@dmarc.brevo.com`) — founder
decision 2026-11-30, monitoring only; do not tighten without a fresh decision (quarantining against
brand-new SPF risks rejecting legitimate senders we have not enumerated).

**Sender authentication on `handleBrevoInbound` — CLOSED 2026-11-30 (defence in depth only).**
`reply.lazynext.com` still has no SPF record of its own and only inherits the organizational
`p=none`; that part is unchanged and is a separate decision. What changed is the handler: it now
reads the inbound payload's `Headers` (Brevo documents the message's complete header set, so
`Authentication-Results`, `ARC-Authentication-Results`, `Received-SPF` and `DKIM-Signature` all
arrive intact) and treats a sender as authenticated only on `dmarc=pass`, or `spf=pass` + `dkim=pass`
when no DMARC verdict exists at all. A header set that contradicts itself is never a pass, and a
failing DMARC is never rescued by passing SPF+DKIM — that combination is the aligned-spoof
signature. **No mail is dropped.** Unauthenticated mail is still ticketed (or still threaded onto its
`[#id]`) with a `[unauthenticated-sender] spf=… dkim=… dmarc=…` marker (or `no-auth-headers-present`
when the payload carried no auth evidence) and priority floored to `low`, and it gets **no auto-ack**
— replying to a `From:` we could not verify is how a forged address turns the mailbox into a
backscatter amplifier. Be clear about the limit: the path secret remains the actual gate and whoever
holds it controls every header including `Authentication-Results`, so this stops a third party who
can only *send mail* with a forged `From:`, not someone who has the secret.
