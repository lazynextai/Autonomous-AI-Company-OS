// Mattermost stack worker — a single Cloudflare Container running postgres +
// mattermost (Team Edition) + nginx on 127.0.0.1, zero external services
// (same pattern as ops/listmonk, ops/postiz). State lives in container fs
// (/data/pg, /data/files — survives sleep) with pg_dumpall snapshots to R2
// every 15min (survives eviction).
import { Container } from "@cloudflare/containers";

interface Env {
  MATTERMOST: DurableObjectNamespace<MattermostStack>;
  POSTGRES_LOCAL_PASSWORD?: string;
  MM_ADMIN_USER?: string;
  MM_ADMIN_PASSWORD?: string;
  MM_SITE_URL?: string;
  ADMIN_RESTART_KEY?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_ACCOUNT_ID?: string;
  R2_ARCHIVE_PASSWORD?: string;
  RECOVERY_ANCHOR_SHA256?: string;
  R2_BUCKET?: string;
}

export class MattermostStack extends Container {
  defaultPort = 9000; // nginx — proxies to mattermost on 127.0.0.1:8065
  sleepAfter = "30m";

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Worker secrets reach the container only through envVars.
    this.envVars = {
      R2_BUCKET: env.R2_BUCKET ?? "",
      REQUIRE_PRIVATE_ARCHIVE: "1",
      MM_SITE_URL: env.MM_SITE_URL ?? "https://mattermost.lazynext.com",
      ...Object.fromEntries(
        [
          "POSTGRES_LOCAL_PASSWORD",
          "MM_ADMIN_USER",
          "MM_ADMIN_PASSWORD",
          "R2_ACCESS_KEY_ID",
          "R2_SECRET_ACCESS_KEY",
          "R2_ACCOUNT_ID",
          "R2_ARCHIVE_PASSWORD",
          "RECOVERY_ANCHOR_SHA256",
        ]
          .filter((k) => (env as unknown as Record<string, string | undefined>)[k])
          .map((k) => [k, (env as unknown as Record<string, string>)[k]]),
      ),
    };
  }

  // Same secret-rotation escape hatch as listmonk/postiz: env vars are baked
  // at container start, so `wrangler secret put` needs a restart to land.
  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/__admin/restart-container") {
      if (request.method !== "POST") {
        return new Response("method not allowed", { status: 405, headers: { Allow: "POST" } });
      }
      const key = (this.env as Record<string, string | undefined>)
        .ADMIN_RESTART_KEY;
      if (!key || request.headers.get("x-admin-key") !== key) {
        return new Response("forbidden", { status: 403 });
      }
      if (url.searchParams.get("hard") === "1") {
        const archive = this.envVars;
        if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(archive.R2_BUCKET ?? "") ||
            archive.R2_BUCKET === archive.CLOUDFLARE_BUCKETNAME ||
            !/^[A-Za-z0-9_-]{64,}$/.test(archive.R2_ARCHIVE_PASSWORD ?? "") ||
            !/^[a-f0-9]{64}$/.test(archive.RECOVERY_ANCHOR_SHA256 ?? "") ||
            !archive.R2_ACCESS_KEY_ID || !archive.R2_SECRET_ACCESS_KEY || !archive.R2_ACCOUNT_ID) {
          return new Response("archive settings missing", { status: 409 });
        }
        await this.destroy();
        return new Response("destroyed — next request rebuilds from R2");
      }
      await this.stop();
      return new Response("stopped — next request boots it fresh");
    }
    return super.fetch(request);
  }
}

// Mattermost is an operator chat surface (admin console, team workspace) and
// must never appear in search results. Its own templates already carry
// `<meta name="robots" content="noindex, nofollow">` on the HTML routes that
// render from the server template (/admin_console, /error, /login) — but the
// root page is the SPA shell, where that meta is fragile (a mobile build or a
// template change silently drops it) and JSON/asset routes never had it at
// all. robots.txt cannot cover the gap either: the zone's Cloudflare Managed
// Content prepends its own group ahead of the origin's appended
// `Disallow: /`, and RFC 9309 resolves an equal-length Allow/Disallow tie in
// favour of allow. So the header is applied to every response here — the same
// durable signal now used on postiz and listmonk — while the existing meta
// tags stay as the belt-and-braces second signal.
const NOINDEX = "noindex, nofollow";

function noindex(res: Response): Response {
  // Never touch a protocol upgrade — Mattermost uses websockets for its
  // realtime channel and rebuilding that Response would drop the socket.
  if (res.status === 101 || res.webSocket) return res;
  const out = new Response(res.body, res);
  out.headers.set("x-robots-tag", NOINDEX);
  return out;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const id = env.MATTERMOST.idFromName("singleton");
    const stub = env.MATTERMOST.get(id);
    return stub.fetch(req).then(noindex, (err) => {
      // A container that never boots must not serve an indexable error page
      // either; label the 502 the same way.
      const out = new Response(`upstream unavailable: ${String(err)}`, {
        status: 502,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
      out.headers.set("x-robots-tag", NOINDEX);
      return out;
    });
  },
};
