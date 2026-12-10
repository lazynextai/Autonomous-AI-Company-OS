# Article distribution posts — 2026-12-11

Founder authorized distributing two newly published DEV.to articles to our own
company social channels through the governance gate
(`config:decision_enforce = approval`). One post per channel, each taking a
different angle. All copy verified clean by `ai-slop-checker` v1.5.0 before
dispatch.

## Articles (live)

- **A1** — https://dev.to/lazynext/your-accessibility-fixes-keep-failing-at-the-end-of-the-sprint-heres-a-checker-you-can-run-first-4gcf
  (accessibility fixes failing at sprint end; run a 75-rule checker first)
- **A2** — https://dev.to/lazynext/we-wrote-a-checker-for-ai-slop-then-ran-it-on-our-own-marketing-site-32e9
  (deterministic AI-slop checker; we scored our own marketing site)

## Posts

### X (@Lazynextai) — A1 angle  — LANDED

- Slop score: **0/100 (clean)**, 243 chars (limit 260)
- Decision package: **5** (approved, expiry 2026-12-31) — pre-seeded standing
  approval, no new package created
- HTTP: **200** (`ok:true, status:201`) — tweet id `2131110343619559736`
- Audit: `episodic_events` scope `connector`, id 814685

```
Our a11y fixes kept landing late and getting cut at sprint end. Now we run a 75-rule checker on the page first, so contrast, labels, and focus traps get caught while there's still time to fix them. Free, no signup: https://checker.lazynext.com
```

### Bluesky (@lazynext.bsky.social) — A2 angle  — LANDED

- Slop score: **0/100 (clean)**, 246 chars (limit 300)
- Decision package: **10** (approved, expiry 2026-12-31) — pre-seeded standing
  approval, no new package created
- HTTP: **200** (`ok:true, status:200`) — post
  `at://did:plc:iqyv5hb24q6wxgyhwqkd3rpt/app.bsky.feed.post/3n4dmps77lw22`
- Audit: `episodic_events` scope `connector`, id 814695

```
We built a deterministic checker for AI slop, then pointed it at our own marketing site. It flagged the usual tells: filler phrases, vague claims, a robotic rhythm. We fixed those before launch and the page now scores 0. https://slop.lazynext.com
```

### Mastodon (@lazynextai) — A1+A2 combined angle  — FAILED (credential)

- Slop score: **0/100 (clean)**, 268 chars (limit 300)
- Decision package: **11** (approved, expiry 2026-12-31) — pre-seeded standing
  approval, gate passed; the failure is NOT a gate block
- HTTP: **401** — body `{"error":"The access token is invalid"}`
- Audit: `episodic_events` scope `connector`, id 814697
- Cause: the `conn:mastodon` access token is stale/expired (mastodon format is
  `<instance_host>:<token>`). The governance gate approved the dispatch; the
  provider rejected the stored credential.

```
Two tools we shipped started as internal gripes. One: accessibility fixes that kept slipping past sprint end. Two: marketing copy that read like a bot wrote it. We turned both into checkers and now run them on ourselves before anything ships. https://slop.lazynext.com
```

**Follow-up (operator):** rotate `conn:mastodon` with a fresh app access token,
then re-dispatch the Mastodon post above. Do not treat the token as fixed until a
dispatch returns 200/201.

## Notes

- Each channel received exactly one dispatch (one audit row per channel, no
  duplicates or retries).
- No new decision packages were created: all three targets already carried
  approved, unexpired standing packages (ids 5 / 10 / 11), so the gate was
  already satisfied. Three `decision_id`s were minted at dispatch (44 X, 45
  Bluesky, 46 Mastodon) recording each gated pass.
- Copy was checked with `node ai-slop-checker/api/cli.js --file <tmp>`; all three
  scored 0 with 0 matches before any dispatch.
