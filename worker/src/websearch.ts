// Search the web through independent providers with bounded request times.
// Serper → SearXNG
// (optional self-hosted upstream via SEARXNG_URL) → Bing HTML scrape →
// Brave HTML scrape → DDG Lite scrape → DDG instant-answer. The scrape
// chain IS the self-hosted option — metasearch running inside the Worker,
// no server to operate. Normalizes results for agents + dashboard;
// `provider` in the response names the winner.
import { Env, json } from "./gateway";

interface Hit {
  title: string;
  url: string;
  snippet: string;
  source: "serper" | "searxng" | "bing" | "brave" | "ddg" | "ddg-answer" | "lazynext.com" | "w3.org";
}

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

export async function serper(env: Env, q: string, n: number): Promise<Hit[] | null> {
  const key = env.SERPER_API_KEY;
  if (!key) return null;
  const r = await fetch("https://google.serper.dev/search", {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(5000),
    headers: { "X-API-KEY": key, "Content-Type": "application/json" },
    body: JSON.stringify({ q, num: n }),
  });
  if (!r.ok) { await r.body?.cancel().catch(() => {}); return null; }
  const d = (await r.json()) as { organic?: { title: string; link: string; snippet?: string }[] };
  return (d.organic ?? []).map((i) => ({
    title: i.title,
    url: i.link,
    snippet: i.snippet ?? "",
    source: "serper" as const,
  }));
}

// DDG Lite (lite.duckduckgo.com) — no key, GET-servable result page. Results
// are <a class='result-link' href="//duckduckgo.com/l/?uddg=ENCODED…">title</a>
// followed by <td class='result-snippet'>…html…</td>; links+snippets pair by
// document order. Kept regex-only and side-effect-free so test/ddg-parser
// can lift the function verbatim (same pattern as focus-budget.test.mjs).
function unescHtml(s: string): string {
  return s.replace(/<[^>]*>/g, "")
    .replace(/&#0*(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, " ").trim();
}

function parseDdgLite(html: string, n: number): { title: string; url: string; snippet: string }[] {
  const unesc = unescHtml;
  const links = [...html.matchAll(
    /<a[^>]+href="\/\/duckduckgo\.com\/l\/\?[^"]*uddg=([^&"]+)[^"]*"[^>]*class='result-link'[^>]*>([\s\S]*?)<\/a>/g,
  )];
  const snips = [...html.matchAll(/<td class='result-snippet'[^>]*>([\s\S]*?)<\/td>/g)];
  return links.slice(0, n).map((m, i) => ({
    title: unesc(m[2]),
    url: decodeURIComponent(m[1]),
    snippet: snips[i] ? unesc(snips[i][1]) : "",
  }));
}

async function ddgLite(q: string, n: number): Promise<Hit[]> {
  const r = await fetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}`, {
    signal: AbortSignal.timeout(5000), headers: { "User-Agent": UA },
  });
  if (!r.ok) { await r.body?.cancel().catch(() => {}); return []; }
  return parseDdgLite(await r.text(), n).map((h) => ({ ...h, source: "ddg" as const }));
}

// Optional self-hosted upstream — any SearXNG instance reachable over HTTPS
// (public instance, tunnel, or the user's own host) serves JSON results and
// covers ~70 engines upstream for free. Absent by default; set SEARXNG_URL.
async function searxng(env: Env, q: string, n: number): Promise<Hit[]> {
  const base = env.SEARXNG_URL;
  if (!base) return [];
  const r = await fetch(
    `${base.replace(/\/+$/, "")}/search?q=${encodeURIComponent(q)}&format=json`,
    { signal: AbortSignal.timeout(5000), headers: { Accept: "application/json", "User-Agent": UA } },
  );
  if (!r.ok) { await r.body?.cancel().catch(() => {}); return []; }
  const d = (await r.json()) as { results?: { title: string; url: string; content?: string }[] };
  return (d.results ?? []).slice(0, n).map((i) => ({
    title: i.title, url: i.url, snippet: i.content ?? "", source: "searxng" as const,
  }));
}

// Bing HTML — results are <li class="b_algo"> blocks with <h2><a> + <p>.
// hrefs are bing.com/ck/a redirects: the real URL is base64url in u=a1….
// Kept regex-only and side-effect-free so tests can lift it verbatim.
function decodeBingUrl(href: string): string {
  const m = href.match(/[?&]u=a1([^&]+)/);
  if (!m) return href;
  try {
    const s = decodeURIComponent(m[1]).replace(/-/g, "+").replace(/_/g, "/");
    return atob(s + "=".repeat((4 - (s.length % 4)) % 4));
  } catch {
    return href;
  }
}

function parseBing(html: string, n: number): { title: string; url: string; snippet: string }[] {
  const unesc = unescHtml;
  const out: { title: string; url: string; snippet: string }[] = [];
  for (const m of html.matchAll(/<li class="b_algo"[^>]*>([\s\S]*?)<\/li>/g)) {
    const a = m[1].match(/<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!a) continue;
    const p = m[1].match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    out.push({ title: unesc(a[2]), url: decodeBingUrl(a[1].replace(/&amp;/g, "&")), snippet: p ? unesc(p[1]) : "" });
    if (out.length >= n) break;
  }
  return out;
}

async function bing(q: string, n: number): Promise<Hit[]> {
  const r = await fetch(`https://www.bing.com/search?q=${encodeURIComponent(q)}`, {
    signal: AbortSignal.timeout(5000), headers: { "User-Agent": UA, Accept: "text/html" },
  });
  if (!r.ok) { await r.body?.cancel().catch(() => {}); return []; }
  const hits = parseBing(await r.text(), n).map((h) => ({ ...h, source: "bing" as const }));
  return relevant(q, hits);
}

/** Drop a provider's hits when none of them mention any query word.
 *
 * Bing answers 200 with unrelated pages (measured 2026-11-11: "accessibility
 * checker" → Detroit Red Wings / Lakshmi Aarti). Returning those to an agent is
 * worse than returning nothing, because the cascade stops on a non-empty result
 * and the agent trusts it. A single shared word (4+ chars) keeps genuine long
 * tail matches while rejecting decoys.
 */
function relevant(q: string, hits: Hit[]): Hit[] {
  if (!hits.length) return hits;
  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
  if (!words.length) return hits;
  const seen = hits.some((h) => {
    const hay = `${h.title ?? ""} ${h.url ?? ""} ${h.snippet ?? ""}`.toLowerCase();
    return words.some((w) => hay.includes(w));
  });
  return seen ? hits : [];
}

// Brave Search HTML — SSR result cards: <div class="snippet svelte-…"> with
// result-content > a[href] (direct URL), a .title element, and a
// .content.line-clamp… description. svelte-* class suffixes rotate, so the
// matches key on the stable class tokens only.
function parseBrave(html: string, n: number): { title: string; url: string; snippet: string }[] {
  const unesc = unescHtml;
  const out: { title: string; url: string; snippet: string }[] = [];
  for (const b of html.split(/<div class="snippet svelte-[^"]*"/).slice(1)) {
    const a = b.match(/<a href="(https?:\/\/[^"]+)"[^>]*class="[^"]*\bl1\b/) ?? b.match(/<a href="(https?:\/\/[^"]+)"/);
    if (!a) continue;
    const t = b.match(/class="title [^"]*"[^>]*>([\s\S]*?)<\/div>/);
    const s = b.match(/class="content [^"]*line-clamp[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    out.push({ title: t ? unesc(t[1]) : "", url: a[1], snippet: s ? unesc(s[1]) : "" });
    if (out.length >= n) break;
  }
  return out;
}

async function brave(q: string, n: number): Promise<Hit[]> {
  const r = await fetch(`https://search.brave.com/search?q=${encodeURIComponent(q)}&source=web`, {
    signal: AbortSignal.timeout(5000), headers: { "User-Agent": UA, Accept: "text/html" },
  });
  if (!r.ok) { await r.body?.cancel().catch(() => {}); return []; }
  return parseBrave(await r.text(), n).map((h) => ({ ...h, source: "brave" as const }));
}

// Last-resort: api.duckduckgo.com instant answers (Abstract + RelatedTopics).
// Sparse for navigational queries but free JSON with no key and no HTML.
async function ddgInstant(q: string, n: number): Promise<Hit[]> {
  const r = await fetch(
    `https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&no_redirect=1`,
    { signal: AbortSignal.timeout(5000), headers: { "User-Agent": UA } },
  );
  if (!r.ok) { await r.body?.cancel().catch(() => {}); return []; }
  const d = (await r.json()) as {
    AbstractURL?: string; AbstractText?: string; Heading?: string;
    RelatedTopics?: { FirstURL?: string; Text?: string; Topics?: { FirstURL?: string; Text?: string }[] }[];
  };
  const hits: Hit[] = [];
  if (d.AbstractURL && d.AbstractText)
    hits.push({ title: d.Heading || q, url: d.AbstractURL, snippet: d.AbstractText, source: "ddg-answer" });
  const flat = (d.RelatedTopics ?? []).flatMap((t) => (t.Topics?.length ? t.Topics : [t]));
  for (const t of flat) {
    if (hits.length >= n || !t.FirstURL || !t.Text) continue;
    hits.push({ title: t.Text.split(" - ")[0], url: t.FirstURL, snippet: t.Text, source: "ddg-answer" });
  }
  return hits.slice(0, n);
}

// A vendor outage should not hide our own documentation. Read the same
// published directory agents see, only for explicit brand queries. Never
// resolve a supplied host, follow a redirect or pass query text to the site.
async function siteDirectory(q: string, n: number): Promise<Hit[]> {
  if (!/(^|\s)(?:site:)?lazynext(?:\.com\/?)?(?:\s|$)/i.test(q)) return [];
  const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const terms = words(q);
  for (const term of ["site", "com", "lazynext", "the", "and", "for", "on", "a"]) terms.delete(term);
  const response = await fetch("https://lazynext.com/llms.txt", {
    redirect: "manual", signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) { await response.body?.cancel().catch(() => {}); return []; }
  const directory = (await response.text()).slice(0, 64_000);
  const seen = new Set<string>();
  const ranked: { hit: Hit; score: number }[] = [];
  for (const m of directory.matchAll(/^- \[([^\]\r\n]+)\]\((https:\/\/[^\s)]+)\)\s*$/gm)) {
    let target: URL;
    try { target = new URL(m[2]); } catch { continue; }
    if (target.username || target.password || target.port || target.search || target.hash ||
        !/^(?:[a-z0-9-]+\.)*lazynext\.com$/.test(target.hostname) || seen.has(target.href)) continue;
    const title = m[1];
    const tokens = words(title + " " + target.pathname);
    const score = [...terms].filter(term => tokens.has(term)).length;
    if (!terms.size ? target.href !== "https://lazynext.com/" : score < Math.ceil(terms.size * 0.6)) continue;
    seen.add(target.href);
    ranked.push({ score, hit: {
      title, url: target.href, snippet: "Listed in the Lazynext site directory.", source: "lazynext.com",
    } });
  }
  return ranked.sort((a, b) => b.score - a.score).slice(0, n).map(row => row.hit);
}

// The WAI index is a backup for standards research when search upstreams
// are unavailable. Extract real anchor labels and URLs from the published
// index. No caller-supplied URL or query goes to this endpoint.
async function standardsDirectory(q: string, n: number): Promise<Hit[]> {
  if (!/\b(?:w3c|wcag|wai|atag|uaag|aria)\b/i.test(q)) return [];
  const index = "https://www.w3.org/WAI/standards-guidelines/";
  const res = await fetch(index, {
    signal: AbortSignal.timeout(5000), redirect: "manual",
    headers: { "User-Agent": "Lazynext-Reference-Directory/1.0 (+https://lazynext.com/docs)" },
  });
  if (!res.ok) { await res.body?.cancel().catch(() => {}); return []; }
  const html = (await res.text()).slice(0, 250_000);
  const terms = [...new Set(q.toLowerCase().replace(/\bsite:\S+/g, "").match(/[a-z0-9]+/g) ?? [])]
    .filter(word => !["the", "on", "and", "for", "w3c", "wai"].includes(word));
  if (!terms.length) return [];
  const ranked = new Map<string, { hit: Hit; score: number }>();
  for (const m of html.matchAll(/<a\b[^>]*?\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const title = unescHtml(m[2]);
    if (!title || title.length > 200) continue;
    let link: URL;
    try { link = new URL(m[1], index); } catch { continue; }
    if (link.origin !== "https://www.w3.org" || link.username || link.password ||
        !link.pathname.startsWith("/WAI/standards-guidelines/") || link.hash || link.search) continue;
    const label = title.toLowerCase().replace(/\bwcag\b/g, "wcag web content accessibility guidelines")
      .replace(/\batag\b/g, "atag authoring tool accessibility guidelines")
      .replace(/\buaag\b/g, "uaag user agent accessibility guidelines");
    const tokens = new Set(label.match(/[a-z0-9]+/g) ?? []);
    const score = terms.filter(term => tokens.has(term)).length;
    if (score < Math.ceil(terms.length * 0.75) || (ranked.get(link.href)?.score ?? 0) >= score) continue;
    ranked.set(link.href, { score, hit: { title, url: link.href, source: "w3.org",
      snippet: "Listed in the W3C Web Accessibility Initiative standards index." } });
  }
  return [...ranked.values()].sort((a,b) => b.score - a.score).slice(0,n).map(row => row.hit);
}

// Treat a standalone site: operator as a result constraint. It never becomes
// a fetch target. Only an exact host or a subdomain satisfies the operator.
function siteFilters(query: string): string[] {
  return [...query.matchAll(/(?:^|\s)site:(\S*)/gi)].map(m => m[1].toLowerCase().replace(/\/$/, ""));
}

function acceptsHost(domain: string, host: string) {
  return host === domain || host.endsWith("." + domain);
}

function usable(query: string, hits: Hit[], filters: string[], n: number): Hit[] {
  const seen = new Set<string>();
  const results: Hit[] = [];
  const terms = query.replace(/(?:^|\s)site:\S+/gi, "").replace(/[^\p{L}\p{N}]+/gu, " ");
  const wantsBrand = /(?:^|\s)lazynext(?:\s|$)/i.test(terms);
  for (const hit of hits) {
    if (typeof hit?.title !== "string" || !hit.title.trim() || typeof hit.url !== "string") continue;
    let u: URL;
    try { u = new URL(hit.url); } catch { continue; }
    if (!["http:", "https:"].includes(u.protocol) || u.username || u.password || seen.has(u.href)) continue;
    if (filters.length && !filters.some(domain => acceptsHost(domain, u.hostname))) continue;
    if (["account.brave.com", "accounts.google.com", "consent.google.com", "login.live.com"].includes(u.hostname))
      continue;
    if (hit.source === "brave" || hit.source === "bing" || hit.source === "ddg") {
      // A generic "checker" or "forms" match is not a result for a named product.
      if (wantsBrand && !/\blazynext\b/i.test(`${hit.title} ${u.hostname} ${u.pathname} ${hit.snippet}`)) continue;
      if (!relevant(terms, [hit]).length) continue;
    }
    seen.add(u.href);
    results.push(hit);
    if (results.length === n) break;
  }
  return results;
}

export async function searchWeb(env: Env, query: string, n: number) {
  const filters = siteFilters(query);
  const directory = ["lazynext.com", () => siteDirectory(query, n)] as const;
  const officialFirst = filters.length === 1 && filters[0] === "lazynext.com";
  const providers = [
    ["serper", () => serper(env, query, n)],
    ["searxng", () => searxng(env, query, n)],
    ["brave", () => brave(query, n)],
    ["bing", () => bing(query, n)],
    ["duckduckgo", () => ddgLite(query, n)],
    ["duckduckgo-answer", () => ddgInstant(query, n)],
  ] as const;
  const order = officialFirst ? [directory, ...providers] : [...providers, directory];
  for (const [provider, fn] of [...order, ["w3.org", () => standardsDirectory(query, n)] as const]) {
    try {
      const results = usable(query, (await fn()) ?? [], filters, n);
      if (results.length) return {
        results, provider, count: results.length,
        scope: ["lazynext.com", "w3.org"].includes(provider) ? "official-site" : "web",
      };
    } catch { /* skip unavailable or malformed upstreams */ }
  }
  return null;
}

export async function handleWebSearch(req: Request, env: Env): Promise<Response> {
  const input = (await req.json()) as { q?: string; limit?: number } | null;
  const query = typeof input?.q === "string" ? input.q.trim() : "";
  if (!query || query.length > 1000) return json({ error: "q must contain 1-1000 characters" }, 400);
  if (siteFilters(query).some(domain => domain.length > 253 ||
      domain.split(".").some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))))
    return json({ error: "Use a hostname with site:" }, 400);
  const limit = input?.limit === undefined ? 8 : input.limit;
  if (!Number.isSafeInteger(limit)) return json({ error: "limit must be an integer" }, 400);
  const result = await searchWeb(env, query, Math.min(Math.max(limit, 1), 10));
  if (result) return json(result);
  return json({ error: "no usable search results", results: [], provider: "none", count: 0 }, 502);
}
