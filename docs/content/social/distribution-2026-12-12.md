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
