# GSC "Blocked due to unauthorised request" — 2026-12-15

Status: fixed and deployed; this PR closes the drift (the code was live before it was committed).

## Symptom

Search Console emailed a **new** indexing reason on 2026-12-15: **"Blocked due to unauthorised
request"**. That reason is a 401/403 on the crawl — distinct from the earlier "Duplicate, Google
chose different canonical than user", which was fixed on 2026-11-06 when
`marketing.lazynext.com` began 301ing to the apex.

## What could NOT be read

**The affected-URL list was never read.** Search Console needs an interactive Google session
(`support@lazynext.com`); no scripted or token path reaches it. Everything below is a
*reproduction* of the crawl, not a reading of GSC's report. Treat the cause as probable, not
proven — the founder step at the end is what closes that gap.

## Reproduction (Googlebot UA, 2026-12-15)

UA `Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)`.

| URL | Status | Note |
| --- | --- | --- |
| all 11 sitemap URLs (8 apex + 2 checker + 1 slop) | 200 | no page of the site is refused |
| `www.lazynext.com/`, `marketing.lazynext.com/docs`, `status.lazynext.com/`, `blog.lazynext.com/` | 301 → 200 | clean |
| `dashboard.lazynext.com/` | 307 → 200 at `/login` | auth gate redirects, does not 401 |
| `penpot.lazynext.com/` | 200 | |
| **`ai-company.lazynext.com/`** | **401** | API host root |
| **`ai-company.lazynext.com/api/v1`** | **401** | appears as literal text on `/docs` |
| `ai-company.lazynext.com/api/v1/health`, `/api/v1/docs` | 200 | public surface |
| `checker.lazynext.com/{a2a,mcp}` | 405 | wrong method, not a block |

The sweep covered every host, every sitemap URL, and every anchor Googlebot would follow out of
the apex HTML. **Exactly two crawler-reachable 401s existed, both on the API host.**

## Cause, and confidence

`ai-company.lazynext.com` is the platform API. Every path sits behind the internal bearer gate
except the public `/api/*` surface, so the root answered a bare
`401 {"error":"unauthorized"}` to anyone — Googlebot included. A root that 401s is the
signature of "Blocked due to unauthorised request", and GSC's **domain property covers every
subdomain**, so an API host's root lands inside the property. The bare `/api/v1` that the live
`/docs` page prints as literal text (`<code>https://ai-company.lazynext.com/api/v1</code>`)
is the second instance: Googlebot follows text URLs.

Confidence: **high on the mechanism, low that it is the whole story** — the GSC URL list was
never read, so other instances cannot be excluded.

## What changed

1. `worker/src/root.ts` (new) — `isApiRoot()` is true only for GET/HEAD on `/` and
   `/index.html`; `apiRootDescriptor()` answers with a 200 JSON descriptor carrying
   `X-Robots-Tag: noindex, nofollow`. Deliberately narrow: every other path, and every mutating
   method on `/`, keeps the bearer gate.
2. `worker/src/index.ts` — one import and one dispatch branch, placed **before** the internal
   bearer gate and before `route()`.
3. `marketing/public/robots.txt` — a dedicated `User-agent: Googlebot` group with
   `Content-Signal: search=yes,ai-train=no,use=reference` and `Allow: /`. Cloudflare *prepends*
   managed content at the edge, so the group cannot be placed ahead of it; robots.txt selects by
   user-agent match, not position (RFC 9309 §2.2.1), so the group existing is what matters.
   Google-Extended stays disallowed in the managed block — an operator decision, not touched.

Tests: `worker/test/api-root.test.mjs` (4, including a source assertion that the root branch
sits before both the gate and `route()`) and `marketing/test/robots-googlebot.test.mjs` (5,
pinning the group's contents, the repeated Content-Signal, that Google-Extended is never named
in the asset file, and that the sitemap lists all 8 real pages). Worker suite **551/551**,
marketing **5/5**.

## Verified live (after deploy, before this PR existed)

- `GET https://ai-company.lazynext.com/` as Googlebot → **200**, `x-robots-tag: noindex,
  nofollow`, JSON descriptor.
- `/health`, `/query`, `/kv/get` → **401**; `POST /` → **401**. The gate is intact.
- `https://lazynext.com/robots.txt` → served file ends with the asset byte-for-byte, Googlebot
  group present.
- Deployed versions: platform `97c92f0c-951d-4efd-96c4-c6166d2e5a2d` (2026-12-15T13:09:12Z),
  marketing `3cf667e8-3b3a-409a-bacc-15c7fd441402` (2026-12-15T14:49:24Z).

This PR is the recovery of that work: the implementing agent deployed it and then died on a
resource limit before committing, and its worktree was later removed with the code
uncommitted. Everything above was reconstructed from the deployed bundle and the live
`robots.txt`, then re-verified with the suites above. **No redeploy is needed** — the live code
is byte-equivalent to what this PR adds, which is exactly why the drift mattered.

## Ruled out vs UNREAD — do not conflate

Ruled out: robots.txt blocking Googlebot (it resolves to an allow-all group), a redirect chain
ending at a block, and any page of the site refusing the crawl.

**NOT ruled out: the WAF.** `security_level`, `bot_management` and `browser_check` all refuse
the deploy token (9109 / 10000 / 9109), so zone security settings were never read. They are
unverified, not clean.

## Still needs the founder

1. Sign in to `search.google.com/search-console` as `support@lazynext.com` → **Indexing → Pages**
   → filter by *Blocked due to unauthorised request* → record the URL list. This is the only way
   to confirm the cause and to catch anything this reproduction missed.
2. **URL Inspection → Request indexing** for the 8 real apex pages (home, pricing, docs, status,
   changelog, blog post, accessibility, legal). The duplicate that caused the 2026-10-22
   canonical complaint was removed on 2026-11-06, so this request is worth making now.
3. Optional: **Security → WAF** → confirm no custom rule or Bot Fight Mode targets Googlebot.
