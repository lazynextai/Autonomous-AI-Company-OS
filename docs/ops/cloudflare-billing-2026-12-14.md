# Cloudflare billing — are the paid plans active after the Dec 10 settlement?

**Verdict: plans active (proven from a signed-in dashboard read, 2026-12-14 19:2x IST / 13:5x UTC).**
Settling evidence: Billing → Subscriptions lists **Workers Paid, R2 Paid, Images Stream Basic, Observability — all "Renews on Jan 7, 2027"**, and the page carries **no overdue/disabled banner**; Invoices lists **IN-92065405 · Dec 1, 2026 · $0.96 · Paid**.

**Correction to the brief (please note):** `IN-92065405` is **$0.96, not $5.90**. The $5.90 charge is a *different, later* invoice `IN-93226422` (Dec 8, Paid). Dec 6 also carries credit memo `IN-92065405-CN-01` **−$4.94, Fully Applied** — the same "credit memo −$4.94" shape as Oct (`IN-81708369-CN-01`) and Nov (`IN-86694892-CN-01`). So the invoice number quoted in the risk note does not match the amount quoted; both amounts are nonetheless settled.

## What was tried

| Path | Check | Literal result |
|---|---|---|
| A (API) | `GET /accounts/$ID/subscriptions` | **403** `{"code":10000,"message":"Authentication error"}` |
| A | `GET /accounts/$ID/billing/profile` | **403** same |
| A | `GET /accounts/$ID/billing/history?per_page=10` | **403** same |
| A | `GET /accounts/$ID/workers/subdomain` | **200** `{"subdomain":"dry-hall-6a50"}` |
| B (dashboard) | `/:account/billing` → `billing/subscriptions` | 200 — **4 results**, all `Renews on Jan 7, 2027`; zero matches for overdue/disabled/downgrade/past due/unpaid/failed banners |
| B | `/:account/billing/invoices` | 200 — `IN-93226422` Dec 8 **$5.90 Paid**; `IN-92065405` Dec 1 **$0.96 Paid**; `IN-86694892` Nov 1 $5.53 Paid; `IN-81708369` Oct 1 $0.00 Paid; both `-CN-01` memos **Fully Applied** |
| B | `/:account/workers-and-pages` | 200 — 16 workers listed incl. container-backed `postiz-stack`, `mattermost-stack`, `listmonk-stack`, `wordpress-blog`; usage window `December 7 – January 7` ($0.00); **no downgrade banner** |
| C (corroboration) | 11 hosts | `lazynext.com` 200 · `dashboard` 307→/login · `checker` 200 · `api/health` 200 `{"ok":true}` · `slop/health` 200 v1.5.0 · `penpot` 200 · `mattermost` 200 · `postiz/api/` 200 `App is running!` · `listmonk` 200 · `blog` 301→apex · `ghost` 200 |

Path A's three 403s are the deploy token's known scope limit — **not evidence of anything**. Path B is the authoritative read.
Path C is corroboration only (containers need Workers Paid; all answered).

## Still needs a human
1. **The recurring bank popup.** Nov's alert cleared only on a re-click of Pay; check `support@lazynext.com` for a "Confirm your payment to Cloudflare" mail on the **Jan 7, 2027** renewal — a Visa Secure OTP needs a human. Note the Dec cycle produced *two* invoices (Dec 1 + Dec 8) with no overdue alert in between.
2. **`billing/history` via API stays 403** for the deploy token. If machine-readable billing is wanted, mint a token with Billing:Read — do not loosen the deploy token.
3. Screenshots: the first capture succeeded; the invoices-page capture timed out (window hidden), so invoice evidence above is DOM text, not an image.
