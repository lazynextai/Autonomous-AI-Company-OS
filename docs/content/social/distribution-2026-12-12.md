# Article distribution posts — 2026-12-12

DEV.to articles **5233919** and **5233920** were live and had **not** been
posted to X or Bluesky. The 2026-12-11 distribution covered articles
5233670 / 5233672 only. Connector-scope rows since 2026-12-10 were still
those three 12-10 dispatches (X 201, Bluesky 200, Mastodon 401) until this
run. Bluesky’s latest post before this run was
`3n4dmps77lw22` (2026-12-10). No episodic payload contained the 5233919 /
5233920 URLs.

Distributed through the same governance-gated connector path as
2026-12-11: admin key, standing approved packages, slop score 0, one post
per channel. Mastodon, LinkedIn, and TikTok were not posted.

## Articles (live)

- **A3** — id 5233919 —
  https://dev.to/lazynext/75-rules-and-the-three-wcag-failures-a-static-scan-cannot-see-23o6
- **A4** — id 5233920 —
  https://dev.to/lazynext/279-writing-patterns-27-categories-what-our-slop-checker-flags-that-an-editor-might-miss-3iek

## Posts

### X (@Lazynextai) — A3 angle — LANDED

- Slop score: **0/100 (clean)**, 234 chars
- Decision package: **5** (approved, expiry 2026-12-31)
- HTTP: **200** (`ok:true, status:201`) — tweet id `2131807118747697627`
- Decision id minted at dispatch: **47** (`executed`)
- Audit: `episodic_events` scope `connector`, id **821514**
- Public: syndication + `x.com/Lazynextai/status/2131807118747697627`
  render the same text and a DEV.to card for A3

```
We published the 75-rule accessibility list. Three checks need a real browser: a keyboard trap, a focus ring you can see, and control contrast. https://dev.to/lazynext/75-rules-and-the-three-wcag-failures-a-static-scan-cannot-see-23o6
```

### Bluesky (@lazynext.bsky.social) — A4 angle — LANDED

- Slop score: **0/100 (clean)**, 258 chars
- Decision package: **10** (approved, expiry 2026-12-31)
- HTTP: **200** (`ok:true, status:200`) — post
  `at://did:plc:iqyv5hb24q6wxgyhwqkd3rpt/app.bsky.feed.post/3n4ihg5p5fl25`
- Decision id minted at dispatch: **48** (`executed`)
- Audit: `episodic_events` scope `connector`, id **821516**
- Public: `bsky.app/profile/lazynext.bsky.social/post/3n4ihg5p5fl25`
  shows the same text

```
We published 279 writing patterns across 27 categories. The slop checker names which pattern fired, so a review can start from the sentence. https://dev.to/lazynext/279-writing-patterns-27-categories-what-our-slop-checker-flags-that-an-editor-might-miss-3iek
```

## Not posted

- Mastodon — account still `suspended: true`, public profile 410. Parked.
- LinkedIn / TikTok — connectors absent; standing stop.

No new decision packages were created. Copy was scored with
`node ai-slop-checker/api/cli.js --file` before dispatch. No new DEV.to
article was written: distribution of 5233919 and 5233920 was the open
discovery leftover.

## Follow-up cross-posts — same day

The first pass landed A3 on X and A4 on Bluesky only. Follow-up
verification found those two posts live and the opposite channels still
missing. The two posts above were left untouched. Only the missing
cross-posts were dispatched, one new post per missing channel, same
governance-gated path, slop score 0. Mastodon, LinkedIn, and TikTok were
not posted.

### Bluesky (@lazynext.bsky.social) — A3 angle — LANDED

- Slop score: **0/100 (clean)**, 239 chars
- Decision package: **10** (approved, expiry 2026-12-31)
- HTTP: **200** (`ok:true, status:200`) — post
  `at://did:plc:iqyv5hb24q6wxgyhwqkd3rpt/app.bsky.feed.post/3n4ihjtqfo22e`
- Decision id minted at dispatch: **49**
- Audit: `episodic_events` scope `connector`, id **821541**
  (`{"id":"bluesky","ok":true,"status":200,"source":"direct"}`)
- Public: `https://bsky.app/profile/lazynext.bsky.social/post/3n4ihjtqfo22e`
  HTTP **200**; API `getPosts` HTTP **200**; author feed now leads with
  this A3 post

```
We published the 75-rule accessibility list. Three of those checks need a real browser: a keyboard trap, a visible focus ring, and control contrast. https://dev.to/lazynext/75-rules-and-the-three-wcag-failures-a-static-scan-cannot-see-23o6
```

### X (@Lazynextai) — A4 angle — LANDED

- Slop score: **0/100 (clean)**, 261 chars
- Decision package: **5** (approved, expiry 2026-12-31)
- HTTP: **200** (`ok:true, status:201`) — tweet id `2131807656394576038`
- Decision id minted at dispatch: **50**
- Audit: `episodic_events` scope `connector`, id **821543**
  (`{"id":"x","ok":true,"status":201,"source":"direct"}`)
- Public: `https://x.com/Lazynextai/status/2131807656394576038` HTTP **200**;
  syndication HTTP **200**; `t.co/er6wFBeslR` 301s to the A4 DEV.to URL

```
We published 279 writing patterns across 27 categories. The slop checker names the pattern that fired, so a review can start from the sentence. https://dev.to/lazynext/279-writing-patterns-27-categories-what-our-slop-checker-flags-that-an-editor-might-miss-3iek
```

### Earlier posts left untouched

- X `2131807118747697627` still carries the original A3 text and
  `t.co/pb33IqofeS` → A3; page HTTP **200**, syndication HTTP **200**
- Bluesky `3n4ihg5p5fl25` still carries the original A4 text; page HTTP
  **200**; author feed still lists it second, created
  `2026-12-12T17:43:21.079Z`
- Earlier audit rows **821514** (x/201) and **821516** (bluesky/200)
  remain; the new rows are **821541** and **821543**
