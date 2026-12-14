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

So no row is expected — but the customer conversation is invisible to
`support_tickets`, which is the real gap.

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

- Brevo webhook **2208042**, type `inbound`, domain **`reply.lazynext.com`**,
  events `[inboundEmailProcessed]`, url `…/api/v1/brevo/inbound/<secret>`; no
  `disabled` flag returned → enabled (not proven by a live delivery).
- Route live: `GET` → 405, `POST` with a bad secret → 403.
- KV `config:inbound_addr` = `support@reply.lazynext.com`; `brevo:webhook_secret`
  present (40 chars, matches the registered URL). H4 ruled out: one D1 DB, no
  `query_audit` write to `support_tickets` after 2026-11-30 (a `DELETE`, not an insert).

## Why the skip rules cannot explain it (H2 ruled out)

`classifyInbound` skips only on a malformed `From:` or `auto` (mailer-daemon/no-reply,
`Auto-Submitted` ≠ `no`, `Precedence: bulk`). The Zoho replies carry none of those.
`SpamScore` only floors priority; unauthenticated senders still mint a ticket (no ack),
so auth cannot hide a row; dedup needs a prior arrival, and there is none. Zoho's
`Auto-Submitted: auto-generated` notices would be skipped — silently, since skips write
no bus row, which is why the gap went unseen.

## Recommended fix

**(a) Human config (not done — routing decision).** In Google Workspace Admin → Apps →
Gmail → Routing, add **dual delivery / a copy** of mail to `support@lazynext.com` →
`support@reply.lazynext.com` (copy, not redirect, so Gmail keeps the thread). Then give
founder replies a Reply-To: Gmail has no per-account setting, so use a Workspace send-as
alias carrying `Reply-To: support@reply.lazynext.com`, or send via `brevoSend`, which
already reads `config:inbound_addr`. Do **not** repoint `lazynext.com` MX at Brevo —
that takes the Workspace mailbox down.

**(b) Code (not applied, no PR).** `worker/src/services.ts` → `parseInboundItem`: accept
Zoho's `[##26153##]` form (ref regex is `/\[#(\d{1,9})\]/`), else a routed Zoho reply
mints a duplicate ticket. `handleBrevoInbound`: publish `support.inbound.skipped` for
`action === "skip"` so silent drops become visible. Neither caused this absence.
