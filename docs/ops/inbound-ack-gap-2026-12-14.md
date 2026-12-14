# Inbound ack gap — no customer has ever received an ack — 2026-12-14

Status: diagnosed (read-only). No config changed, no mail sent, nothing deployed.

## Verdict: **1b** — the auth headers are there; the parser reads the wrong shape

Brevo's `Headers` is **an array of full header lines** (`"Name: value"` strings), not a
name → value map. Their sample payload (`developers.brevo.com/docs/inbound-parse-webhooks`)
shows `"Headers": {"Return-Path": …, "Received": [4 strings], "ARC-Authentication-Results": …}`;
"string or []string" describes the *array elements*. `parseInboundItem` (`services.ts:1487`)
runs `Object.entries(h)` on that array → `headers["0"] = "ARC-Authentication-Results: i=1; …"`;
`inboundSenderAuth` (`services.ts:1400`) reads the *keys*, finds none, reports `present:false`
→ `no-auth-headers-present` — while `dmarc=pass` sits unparsed in `headers["0"]`. Tests miss
it: `brevo-inbound.test.mjs` fixtures use the map shape.

Evidence: (1) the set is not empty on relay mail — `X-GND-Status`, `Received` hops and
`Delivered-To` are always added by Brevo's inbound MTA, so a parser reading those logs
`present:true`; it logged zero keys. (2) The 2026-11-30 probe (bus 30610) hit the same marker
— the defect predates today; commit `809d988` only ever checked the *docs*, never a live
payload. (3) All four `support.inbound` rows ever (30610, 34024, 34032, 34033) read
`authenticated:false` + `no-auth-headers-present`.

**Unverified, and it matters:** no raw payload survives. `bus_messages` stores only `{from,
subject, ticket_id, threaded, authenticated, auth_mark}`; the dedup KV keys keep message ids
only; the worker has no logpush. So 1b rests on documented shape + code path + the zero-key
signature, **not on a captured payload** — logging `Object.keys(item.Headers)` settles it.

## Header names wanted vs present

`inboundSenderAuth` reads keys `authentication-results`, `arc-authentication-results`,
`received-spf`, `dkim-signature`. What arrives is `Authentication-Results: <mx>; dmarc=pass …`,
`ARC-Authentication-Results: i=1; mx…; dmarc=pass …`, `Received-SPF: pass (…)`,
`DKIM-Signature: v=1; …` — each an **element** of the array, never a key. `authVerdict()`'s
regex works on the value; it never sees one. Fix = one branch in `parseInboundItem`: when `h`
is an array, split each string on the first `": "`. Not applied.

## Consequence — yes, a no-ref reply from an existing customer mints a duplicate

`classifyInbound` (`services.ts:1545`) returns `thread` only when `ticketRef != null`, and
that comes solely from the subject regex; `InReplyTo`/`References` are parsed by neither and
`support_tickets` has no `message_id` column to match them against. A reply without `[#id]`
falls to `action:"ticket"` → `INSERT` → new ticket + new `[#id]`. True today **independent of
auth** — every customer who replies without quoting our tag duplicates their thread. Test B
only threaded because its subject carried `[## 9 ##]`.

## Options, ranked by cost

**(a) Ack when the sender's domain is ours, or on any first-time mail.** One condition at
`services.ts:1622`. Risk: reopens backscatter for a forged `From:` — bounded (one mail per
forgery, no loops since replies are never re-acked), but a reflector on our reputation.

**(b) Fall back to `X-GND-Status: LEGIT`.** ~5 lines after the shape fix. Risk: **not
authentication** — GND is a spam verdict on envelope/IP/body, not From alignment; a spoofed
`From:` to a clean inbox reads `LEGIT`. Safe as a priority tier, not as an ack gate.

**(c) Drop the dependency on the ack: thread a no-ref reply onto the newest open ticket from
that address.** `SELECT id FROM support_tickets WHERE email=? AND status IN ('open','pending')
ORDER BY updated_at DESC LIMIT 1` before the insert. ~15 lines + tests, one lookup per
new-ticket mail. Risk: a second topic without a tag gets folded in — acceptable for a support
inbox, but it moves the model from one-mail-one-thread to one-address-one-thread; human call.

**(d) Fetch headers from Brevo's API.** **Not viable.** `GET /v3/inbound/events/{uuid}`
returns `{receivedAt, deliveredAt, messageId, sender, recipient, subject, attachments, logs}`
— **no `Headers`**; the list endpoint is list-only; the raw-message API is "future", unshipped.

## Recommendation — **founder decision, not made here**

**Treat the shape fix as a bug fix (not an option), then do (c); hold (a) as a stopgap.**
Until it lands every mail is unauthenticated and no auth policy can be evaluated at all. After
it, our own mail authenticates and the ack fires for self-sent tests — but customer mail still
hinges on the customer's domain publishing DMARC, so (c) is what removes the failure for the
general case, and it works even if the ack never does. (a) is a real trade (silence for every
customer vs backscatter for a forger); my read is it is currently backwards, but that is yours.

Mail to `support@lazynext.com` still never reaches Brevo inbound parse — a separate, open
human gap (`docs/ops/support-ticket-gap-2026-12-14.md`). This is the second half: mail that
does arrive still gets no ack.
