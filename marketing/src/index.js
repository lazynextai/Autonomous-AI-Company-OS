// marketing.lazynext.com → lazynext.com 301 (2026-11-06).
//
// The marketing site is bound to three hostnames — lazynext.com,
// www.lazynext.com and marketing.lazynext.com — and all three served
// byte-identical copies of every page. Search Console reported
// "Duplicate, Google chose different canonical than user" twice on 2026-10-22,
// i.e. Google overrode our canonical tag and indexed the marketing host,
// leaving almost the whole domain out of the index. A 301 removes the
// duplicate outright instead of asking Google to adjudicate it.
//
// `_redirects` cannot express this: Workers static assets explicitly do not
// support domain-level redirects — see
// developers.cloudflare.com/workers/static-assets/redirects ("Domain-level
// redirects ❌"). This Worker runs first for every request, redirects ONLY the
// marketing host, and passes everything else through to the assets binding so
// `_headers` and `_redirects` keep applying to asset responses unchanged.

const CANONICAL_HOST = "lazynext.com";
const REDIRECT_HOST = "marketing.lazynext.com";

// These public HTML pages cannot be read cross-origin from the status tab.
// Issue fresh HEAD requests without any browser headers or credentials.
const PUBLIC_PAGES = [
  "https://dashboard.lazynext.com/login",
  "https://checker.lazynext.com/",
  "https://slop-checker.lazynext.com/",
  "https://penpot.lazynext.com/",
  "https://workspace.lazynext.com/",
];

async function publicReadings(request, ctx) {
  const url = new URL(request.url);
  if (url.search) return new Response(null, { status: 400 });
  if (!["GET", "HEAD"].includes(request.method)) {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const key = new Request("https://lazynext.com/status/pages.json");
  const cache = caches.default;
  let response = await cache.match(key).catch(() => null);
  if (!response) {
    const checkedAt = new Date().toISOString();
    const pages = await Promise.all(PUBLIC_PAGES.map(async (target) => {
      try {
        const res = await fetch(target, {
          method: "HEAD", redirect: "manual", cache: "no-store",
          signal: AbortSignal.timeout(5000),
        });
        const redirect = res.status >= 300 && res.status < 400;
        return { url: target, status: redirect ? null : res.status };
      } catch {
        return { url: target, status: null };
      }
    }));
    response = Response.json({ checkedAt, pages }, { headers: {
      "Cache-Control": "public, max-age=0, s-maxage=45",
      "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex",
    } });
    ctx.waitUntil(cache.put(key, response.clone()).catch(() => {}));
  }
  return request.method === "HEAD" ? new Response(null, { headers: response.headers }) : response;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // A redirect never carries a body, so only GET/HEAD are eligible. A 301 on
    // a POST would silently drop the request — pass those through untouched.
    if (
      url.hostname === REDIRECT_HOST &&
      (request.method === "GET" || request.method === "HEAD")
    ) {
      // Preserve the path and query string exactly:
      // /docs?x=1 → https://lazynext.com/docs?x=1
      const target = new URL(`${url.pathname}${url.search}`, `https://${CANONICAL_HOST}`);
      return new Response(null, {
        status: 301,
        headers: { Location: target.toString() },
      });
    }
    if ((url.hostname === CANONICAL_HOST || url.hostname === "www.lazynext.com")
        && url.pathname === "/status/pages.json") return publicReadings(request, ctx);

    // Apex, www, preview hosts and non-GET requests: serve assets exactly as
    // the assets-only worker did before (which applies _headers/_redirects).
    return env.ASSETS.fetch(request);
  },
};
