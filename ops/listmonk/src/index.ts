// Listmonk stack worker — a single Cloudflare Container running postgres +
// listmonk + nginx on 127.0.0.1, zero external services (same pattern as
// ops/postiz). State lives in container fs (/data/pg, survives sleep) with
// encrypted Postgres snapshots while running.
import { Container } from "@cloudflare/containers";

interface Env {
  LISTMONK: DurableObjectNamespace<ListmonkStack>;
  POSTGRES_LOCAL_PASSWORD?: string;
  LISTMONK_ADMIN_USER?: string;
  LISTMONK_ADMIN_PASSWORD?: string;
  LISTMONK_API_USER?: string;
  LISTMONK_API_TOKEN?: string;
  ADMIN_RESTART_KEY?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_ACCOUNT_ID?: string;
  R2_ARCHIVE_PASSWORD?: string;
  RECOVERY_ANCHOR_SHA256?: string;
  R2_BUCKET?: string;
}

export class ListmonkStack extends Container {
  defaultPort = 9000; // nginx — proxies to listmonk on 127.0.0.1:9001
  sleepAfter = "30m";

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Worker secrets reach the container only through envVars.
    this.envVars = {
      R2_BUCKET: env.R2_BUCKET ?? "",
      REQUIRE_PRIVATE_ARCHIVE: "1",
      ...Object.fromEntries(
        [
          "POSTGRES_LOCAL_PASSWORD",
          "LISTMONK_ADMIN_USER",
          "LISTMONK_ADMIN_PASSWORD",
          "LISTMONK_API_USER",
          "LISTMONK_API_TOKEN",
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

  // Same secret-rotation escape hatch as postiz-stack: env vars are baked at
  // container start, so `wrangler secret put` needs a restart to land.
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

// Listmonk is an operator mailing tool (campaigns, subscriber admin) and must
// never appear in search results. robots.txt cannot express that here: the
// zone's Cloudflare Managed Content prepends its own `User-agent: * / Allow: /`
// group ahead of the origin's appended group, and RFC 9309 resolves an
// equal-length Allow/Disallow tie in favour of allow — and worse, the origin
// group explicitly ALLOWS `/subscription/form`, so the one genuinely public
// path is crawlable by design. The header is the durable signal and is applied
// to every response (200s, redirects, errors) so no path leaks a crawlable
// surface downstream of a soft 404 or a login redirect.
//
// Deliberate consequence: `/subscription/form` is a real public subscribe page
// and still WORKS — this only tells crawlers not to rank it. An internal
// tool's signup form has no business in an index.
const NOINDEX = "noindex, nofollow";

function noindex(res: Response): Response {
  // Never touch a protocol upgrade — rebuilding the Response would drop the
  // socket. (Listmonk has no websocket surface today; guard anyway.)
  if (res.status === 101 || res.webSocket) return res;
  const out = new Response(res.body, res);
  out.headers.set("x-robots-tag", NOINDEX);
  return out;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const id = env.LISTMONK.idFromName("singleton");
    const stub = env.LISTMONK.get(id);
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
