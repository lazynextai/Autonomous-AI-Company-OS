// Crawler-facing descriptor for the API host root (2026-12-15).
//
// `ai-company.lazynext.com` is the platform API. Every path on it sits behind
// the internal bearer gate except the public `/api/*` surface, so the root
// (`/`) answered a bare `401 {"error":"unauthorized"}` to anyone — Googlebot
// included. Search Console reported that as the new indexing reason
// "Blocked due to unauthorised request" (the domain property covers every
// subdomain, so an API host's root is inside it).
//
// A root is the one URL every crawler tries first, and it is the only URL on
// this host that cannot carry a credential. Answering it with a 200 machine
// readable descriptor makes the host self-describing to crawlers and agents
// instead of looking like an auth wall, and `X-Robots-Tag: noindex` keeps the
// endpoint out of the search index — the point is "do not report this as a
// broken page", not "index the API".
//
// Deliberately narrow: GET/HEAD on `/` and `/index.html` only. Every other
// path keeps the existing bearer gate untouched.

const ROOT_PATHS = new Set(["/", "/index.html"]);

/** True for the only paths that answer anonymously on the API host. */
export function isApiRoot(method: string, path: string): boolean {
  if (method !== "GET" && method !== "HEAD") return false;
  return ROOT_PATHS.has(path);
}

/** 200 descriptor for the API root; noindex so a crawler never indexes it. */
export function apiRootDescriptor(json: (data: unknown, status?: number, extra?: Record<string, string>) => Response, origin: string): Response {
  return json(
    {
      name: "Lazynext Platform API",
      description:
        "Lazynext operations API for tasks, connectors, governance and supporting tools. Private signup reviews and handovers use separate access controls.",
      status: "ok",
      auth: "Authenticated endpoints require an API key (Authorization: Bearer lzk_...). Public endpoints live under /api/v1/.",
      urls: {
        docs: `${origin}/api/v1/docs`,
        openapi: `${origin}/api/v1/openapi.json`,
        health: `${origin}/api/v1/health`,
        agent_card: `${origin}/.well-known/agent.json`,
      },
      site: "https://lazynext.com",
      noindex: true,
    },
    200,
    {
      // The host is not a website: keep the API root out of the index, and keep
      // a crawler from treating this descriptor as the canonical page.
      "x-robots-tag": "noindex, nofollow",
      "cache-control": "public, max-age=300",
    },
  );
}
