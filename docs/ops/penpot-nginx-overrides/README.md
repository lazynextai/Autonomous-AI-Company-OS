# Penpot nginx overrides (version-controlled 2026-11-30)

Byte-identical copy of `/Users/avaspatel/penpot/nginx-overrides/` — that stack is not a git repo.
Files: `nginx-security-headers.conf`, `location.d/00-noindex.conf`,
`location.d/external-locations.conf`, `server.d/mcp-locations.conf`, `http.d/resolvers.conf`.

## What it does
Puts `X-Robots-Tag: noindex, nofollow` on every `penpot.lazynext.com` response by replacing the image's
shared `/etc/nginx/nginx-security-headers.conf`. robots.txt cannot do this: the zone's Cloudflare
Managed file prepends `User-agent: * / Allow: /`, and under **RFC 9309** a later `Disallow: /` ties
with it — **allow wins** — so the header is the durable fix.

## Mounts (frontend service, overrides only)
```yaml
    volumes:
      - ./nginx-overrides/nginx-security-headers.conf:/etc/nginx/nginx-security-headers.conf:ro
      - ./nginx-overrides/http.d:/etc/nginx/overrides/http.d:ro
      - ./nginx-overrides/server.d:/etc/nginx/overrides/server.d:ro
      - ./nginx-overrides/location.d:/etc/nginx/overrides/location.d:ro
```

## Two traps
1. `add_header` does **not inherit** into a location that declares its own — a server-level header
   misses `/js/main.js` and `/internal/assets`, so the shared include was *replaced*, not added beside.
2. Mounting a directory **shadows files added at runtime** — `http.d/`/`server.d/` silently dropped
   `resolver 127.0.0.11` and the three `/mcp/*` locations; all three were captured live and restored here.

## Restore & verify
Copy this directory back to `/Users/avaspatel/penpot/nginx-overrides/` (keep the subpaths), then
`docker compose up -d penpot-frontend`. A 502 below means `mcp-locations.conf` did not come back.
```bash
curl -sS -o /dev/null -D - https://penpot.lazynext.com/ | grep -i x-robots-tag  # noindex, nofollow
curl -s -o /dev/null -w '%{http_code}\n' https://penpot.lazynext.com/mcp/sse     # 200
curl -s -o /dev/null -w '%{http_code}\n' https://penpot.lazynext.com/mcp/stream  # 406
curl -s -o /dev/null -w '%{http_code}\n' https://penpot.lazynext.com/mcp/ws      # 426
```
