# Mastodon suspension appeal — 2026-12-12

Founder-authorized one appeal for the existing company account only.
No second account, no rename request, no personal ID / selfie / passport,
no follow-up after this send.

## Account

- Instance: `mstdn.social`
- Handle: `@lazynext`
- Account id: `117365722506104764`
- Created: `2026-10-01`
- Company: UNITED GLOBAL VENTURES PRIVATE LIMITED / Lazynext
- Company email: `support@lazynext.com`

## Path used

In-product appeal preferred first. The 2026-10-13 suspension mail from
`hello@` pointed at `https://mstdn.social/disputes/strikes/37106`. Opening
that URL without a session redirects to `/auth/sign_in` with “You need to
log in or sign up before continuing.” Login as the suspended account
failed with the exact on-page error **Invalid email address or password.**
The stored signup password did not open the account. No password reset,
no new account.

No public `/contact` form (`/contact` 404). About page
`https://mstdn.social/about` lists Contact as `mailto:hello@`. That is the
documented instance contact.

Appeal sent from Gmail as `Lazynext AI <support@lazynext.com>` to
`hello@`.

## Send

- Sent: **2026-12-12 23:27:56 IST** (`Sat, 12 Dec 2026 23:27:56 +0530`)
- Gmail Sent id: `184`
- Message-ID: `<CAN39tRpuytGhDTA3Z=FnCYAGPPkCpynkp0zKNHFoPJm+LgeNgw@mail.gmail.com>`
- Subject: `Appeal for suspended account @lazynext`
- IMAP Sent check after send: exactly **1** message to `hello@`

Gmail confirmation toast: **Message sent** (with Undo / View message).
Undo was not used.

Body sent:

```
Hello,

This is an appeal for the company account @lazynext on mstdn.social (UNITED
GLOBAL VENTURES PRIVATE LIMITED / Lazynext). The account was created on
2026-10-01 and currently shows 0 posts. The account is suspended, and the
public profile returns 410.

Could you tell us why the account was suspended? If the suspension was a
false positive, please restore it.

You can reply to support@lazynext.com.

Thank you,
Lazynext
```

No company papers were requested, so none were uploaded.

## Account status after send

Checked 2026-12-12 23:28 IST:

- `GET https://mstdn.social/api/v1/accounts/lookup?acct=lazynext` → id
  `117365722506104764`, `suspended: true`, `statuses_count: 0`
- Public profile `https://mstdn.social/@lazynext` → **HTTP 410**

Restoration, if any, waits on the instance. No second appeal.
