# Support ticket gap — ticket 26153 (The Startup Zone) — 2026-12-14

Status: diagnosed (read-only). No production config changed, nothing deployed.

## Verdict: H1 — the mail never reached Brevo inbound parse

Deciding evidence, two independent halves:

1. `lazynext.com` MX = `1 smtp.google.com` (Google Workspace, no inbound webhook);
   `reply.lazynext.com` MX = `inbound1/inbound2.sendinblue.com` (Brevo) — the only
   domain that feeds `handleBrevoInbound`.
2. Every inbound message in the thread is `To: … <support@lazynext.com>`. Gmail
   `to:support@reply.lazynext.com` → 0 threads, `deliveredto:` → 0. The only
   `support.inbound` bus row ever is a synthetic probe (2026-11-30).

No row is therefore expected — but the conversation is invisible to `support_tickets`,
which is the real gap.

### Literal `To:` of the thread (latest inbound, id `1a2747f5749dc9e1`)

    To: Lazynext AI <support@lazynext.com>
    Cc: Avas patel <support@lazynext.com>
    From: The Startup Zone <support@thestartupzone.zohodesk.com>

Subject carries Zoho's `[## 26153 ##]` ref; our 17:46 / 17:47 / 18:12 IST replies went
from `support@lazynext.com` **without a `Reply-To` header**, so the thread lives in Gmail only.

## Recent-row state (production D1, read via `/query`)

| table | rows | max `created_at` |
|---|---|---|
| `support_tickets` | 2 (both self-tests #5/#6) | 2026-10-07T19:17:49.110Z |
| `bus_messages` `support.inbound` | 1 (synthetic probe, ticket 7 — deleted) | 2026-11-30T18:27:13.273Z |
| `email_events` | 732 (transactional only) | 2026-12-14T09:19:10.451Z |

The 2026-10-07 last-row claim is confirmed; nothing inbound ticketed since 2026-09-28.

## Webhook / secret state (H3 ruled out)

- Brevo webhook **2208042**, type `inbound`, domain **`reply.lazynext.com`**, events
  `[inboundEmailProcessed]`, url `…/api/v1/brevo/inbound/<secret>`; no `disabled` flag
  returned → enabled (not proven by a live delivery). Route live: `GET` → 405, `POST`
  with a bad secret → 403.
- KV `config:inbound_addr` = `support@reply.lazynext.com`; `brevo:webhook_secret`
  present (40 chars, matches the registered URL). H4 ruled out: one D1 DB, no
  `query_audit` write to `support_tickets` after 2026-11-30 (a `DELETE`, not an insert).

## Why the skip rules cannot explain it (H2 ruled out)

`classifyInbound` skips only on a malformed `From:` or `auto` (mailer-daemon/no-reply,
`Auto-Submitted` ≠ `no`, `Precedence: bulk`); the Zoho replies carry none of those.
`SpamScore` only floors priority; unauthenticated senders still mint a ticket (no ack);
dedup needs a prior arrival, and there is none. Zoho's `Auto-Submitted: auto-generated`
notices would be skipped — silently, since skips write no bus row, which is how this gap
went unseen.

## Recommended fix

**(a) Human config (not done — routing decision).** Google Workspace Admin → Apps →
Gmail → Routing: add a **copy / dual delivery** of mail to `support@lazynext.com` →
`support@reply.lazynext.com` (copy, not redirect, so Gmail keeps the thread). Give founder
replies a Reply-To via a Workspace send-as alias (`Reply-To: support@reply.lazynext.com`)
or by sending through `brevoSend`, which already reads `config:inbound_addr`. Do **not**
repoint `lazynext.com` MX at Brevo — that takes the Workspace mailbox down.

**(b) Code (not applied, no PR).** `worker/src/services.ts` → `parseInboundItem`: accept
Zoho's `[##26153##]` form (ref regex is `/\[#(\d{1,9})\]/`), else a routed Zoho reply mints
a duplicate ticket. `handleBrevoInbound`: publish `support.inbound.skipped` for
`action === "skip"` so silent drops become visible. Neither caused this absence.
## Copy route — attempted 2026-12-14, blocked by a password re-challenge

Founder approved the copy route (recipient address map, `support@lazynext.com` →
`support@reply.lazynext.com`, "also deliver to the original recipient" on). The change
**was not made**: `https://admin.google.com/ac/apps/gmail/routing` bounced to
`accounts.google.com/v3/signin/challenge/pwd` — *"Google wants to make sure that it's
really you trying to access admin.google.com"*, with an `Enter your password` field. The
existing browser session carries `support@lazynext.com` (Google's chooser shows it
pre-selected) but Admin requires a fresh credential, which is a human step.

No credentials were entered and no code flow started, so nothing is half-configured and
no rule exists to remove. The Routing page itself was never rendered, so **whether this
tenant's UI offers "Also deliver to the original recipient" is still unknown** — check
that before saving, and refuse a "Change envelope recipient" redirect, which would take
the mailbox down.

To finish, a person must sign in to `admin.google.com` as `support@lazynext.com` (expect a
2-step prompt after the password) and leave the tab on the Routing page. Then the E2E is
mechanical: mail `support@lazynext.com` from `support@lazynext.com` with subject
`INBOUND-ROUTE-TEST-2026-12-14`, poll `support_tickets` twice over ~3 min (Brevo parse
lag), and check `bus_messages` for `support.inbound%`.

Note for whoever reads the first result: a recipient address map matches the **envelope
recipient**, so it catches customer mail and customer replies that Cc `support@`, and
deliberately does **not** catch our own outbound replies — copying those would mint a
phantom ticket per reply. The separate `Reply-To: support@reply.lazynext.com` item in
recommendation (a) is still needed for replies to thread; the copy route alone does not
fix that.

## Resolution — code half shipped and live 2026-12-14

PR [#145](https://github.com/lazynextai/Autonomous-AI-Company-OS/pull/145) merged
squash as `0cb5d4e`; worker deployed as version `2bc09378-c643-4d4e-81e3-0456154f554e`.

**Ref regex widened** — `parseInboundItem` now matches
`/\[#{1,2}\s*(\d{1,9})\s*#{0,2}\]/`, which covers our own `[#123]`, Zoho Desk's
`[## 26153 ##]` and `[##26153##]`, and the spaced single-hash `[# 123 #]` /
`[#123 #]`. The id stays bounded to 9 digits, so a 12-digit number still mints a
new ticket instead of appending a stranger's mail to a real one. `exec()` keeps
the first match, so a subject quoting an older ticket threads onto the one it
leads with. A routed Startup Zone reply will now append to 26153 rather than
minting a duplicate.

**Skips are observable** — `classifyInbound` returns a named `skipReason`
(`malformed-from` | `auto-sender` | `auto-submitted` | `precedence`) instead of
the old bare `auto` boolean; the skipped *set* is unchanged, only the label is
new. Every skip now writes one `bus_messages` row on `support.inbound.skipped`
(`{reason, from, subject, at}`) plus a structured `support_inbound_skipped` log
line. Both are best-effort (`publishToBus(...).catch(() => {})`), so a bus
outage can never fail the webhook.

Verified: suite **518/518** (15 added, zero existing assertions modified —
the accepted-mail contract is still proven by the original 18), `tsc --noEmit`
clean, CI `worker`/`python`/`dashboard` green, and the deployed route answers
correctly (inbound `GET` → 405, bad secret `POST` → 403, `/health` → 200).

**Still open, and it is the human half:** the copy route above. Until someone
signs in to `admin.google.com`, mail to `support@lazynext.com` still creates no
ticket — the code now handles such mail correctly the moment it arrives, but
nothing routes it there yet. Recommendation (a)'s `Reply-To` item is also
unshipped and still needed for replies to thread.

## End-to-end proof — 2026-12-14

Real mail through Brevo inbound parse (webhook 2208042) into the deployed
`2bc09378` handler. Baseline: `support_tickets` = 2 rows, `support.inbound` = 1
row (30610), `support.inbound.skipped` = 0 rows.

**Test A — skip path: PASS.** Sent from `no-reply@reply.lazynext.com` to
`support@reply.lazynext.com`, subject `INBOUND-E2E-SKIP-2026-12-14`. Delivered
15:38:42Z, handled 15:39:23Z. `bus_messages` row **34029**:
`support.inbound.skipped` → `{"reason":"auto-sender","from":"no-reply@reply.lazynext.com","subject":"INBOUND-E2E-SKIP-2026-12-14","at":"2026-12-14T15:39:23.835Z"}`.
Ticket count 3 → 3, no row for that subject. Route caveat: `/email/send` pins
the sender to `support@lazynext.com`, so the auto-sender address was sent via
the Brevo API directly with a verified-domain From; the same handler consumed
it. (Two earlier attempts from `no-reply@example.com` never arrived — Brevo
refused the unverified sender: *"the sender you used no-reply@example.com is
not valid"*.)

**Test B — widened ref regex: PASS.** Control mail (Test C) minted ticket **9**
(`INBOUND-E2E-THREAD-2026-12-14`, 15:42:01Z, body_len 169, updated_at ==
created_at). Then `Re: [## 9 ##] Test thread INBOUND-E2E-THREAD-2026-12-14`
at 15:44:46Z. Count **4 → 4**; ticket 9 `body_len 169 → 355`,
`updated_at 15:42:01.639Z → 15:45:06.267Z`, body tail `--- reply … --- /
[bccdiifg…](…) zoho-form ref reply`. Bus row **34033**: `ticket_id:9,
threaded:true`. No ack (`acked:false` — row count constant is the contract).

**Test C — control: PASS.** Plain mail, no ref, 15:41:31Z → exactly one new
row, ticket **9**, subject matches, count 3 → 4.

**Still unproven: the ack branch.** Every send today arrived with
`auth_mark: [unauthenticated-sender] no-auth-headers-present` (Brevo strips the
auth headers on its own relay traffic), so no `ticket:N` ack was emitted and
the authenticated-sender ack path has still never run in production.

Test tickets kept as evidence, **not deleted**: **8** (skip-door probe that was
minted because `/email/send` cannot forge a sender — low priority) and **9**
(thread target, updated by Test B).
