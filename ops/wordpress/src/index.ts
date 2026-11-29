// WordPress blog worker — one Cloudflare Container running the patched
// wordpress:apache image (sqlite dropin baked into wp-config — no MySQL).
// WP lives on the container fs; first boot seeds /var/www/html.
import { Container } from "@cloudflare/containers";

interface Env {
  WP: DurableObjectNamespace<WordpressBlog>;
  EPHEMERAL: KVNamespace;
}

export class WordpressBlog extends Container {
  defaultPort = 3000; // apache
  sleepAfter = "30m";

  override async fetch(request: Request): Promise<Response> {
    // Debug: report the URL the DO receives across the stub boundary.
    const u = new URL(request.url);
    if (u.searchParams.get("__echo") === "1") {
      return new Response(`DO sees: ${request.url}\n`);
    }
    // Bypass Container.containerFetch: the runtime's health-check follows
    // redirects and newer hosts reject the https Request carried as fetch
    // init. Start the container ourselves, poll the port with a plain
    // RequestInit (no Request object), never follow upstream redirects.
    if (!this.container.running) {
      await this.container.start();
      const p = this.container.getTcpPort(this.defaultPort);
      let up = false;
      for (let i = 0; i < 90; i++) {
        try {
          await p.fetch("http://containerstarthealthcheck/", { redirect: "manual" });
          up = true;
          break;
        } catch {
          if (this.container.running) { await new Promise(r => setTimeout(r, 1000)); continue; }
          break;
        }
      }
      if (!up) return new Response("container port never listened", { status: 503 });
    }
    const httpUrl = request.url.replace(/^https:/, "http:");
    if (u.searchParams.get("__auth") !== null) {
      return new Response(`auth-in-DO: ${request.headers.get("authorization") ?? "absent"}\n`);
    }
    const fwd = new Headers(request.headers);
    fwd.set("X-Forwarded-Proto", "https");
    const port = this.container.getTcpPort(this.defaultPort);
    const body = request.method === "GET" || request.method === "HEAD" ? null : await request.arrayBuffer();
    return port.fetch(httpUrl, {
      method: request.method,
      headers: fwd,
      body,
      redirect: "manual",
    });
  }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.envVars = {};
  }
}

// Returned when a browser GET catches the container mid-boot (~45-75s cold
// start). The DO-side boot keeps running after we answer, so the client's
// refresh lands on a warm container. 503 + Retry-After keeps crawlers from
// indexing the placeholder while meta refresh recovers real visitors.
const WARMING_PAGE = `<!doctype html><html><head><meta charset="utf-8">
<meta name="robots" content="noindex"><meta http-equiv="refresh" content="15">
<title>Lazynext Blog</title><style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
background:#0a0a0f;color:#f5f5f7;font-family:system-ui,sans-serif;text-align:center}
h1{font-weight:600;font-size:1.4rem}p{color:#9696a0;font-size:.95rem}
</style></head><body><div><h1>Lazynext</h1>
<p>The blog is warming up — this page reloads automatically.</p></div></body></html>`;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    // Permanent redirects for content that CANNOT survive on this blog.
    // The container has no durable volume for WP content: a cold boot restores
    // the baked image, so any post published at runtime disappears and the
    // default "Hello world!" comes back (observed 2026-11-06 — a post 404'd
    // ~40 min after publishing). These paths are therefore served from the
    // durable static pages on the apex, so the URLs stay correct forever.
    const REDIRECTS: Record<string, string> = {
      // The blog home is the page Googlebot was hitting during the ~20 s cold
      // start and recording as "Server error (5xx)" + "Excluded by 'noindex'".
      // There is nothing to index here any more (every post redirects), so the
      // front page becomes a redirect too and the 503-then-noindex cycle can
      // never be observed by a crawler.
      "/": "https://lazynext.com/",
      "/hello-world/": "https://lazynext.com/",
      "/three-times-our-own-metrics-lied-to-us/":
        "https://lazynext.com/blog/three-times-our-own-metrics-lied-to-us/",
      // WordPress leftovers that are reachable past the front-page redirect.
      // The root redirects, but these generated paths were still served by
      // the container with a bare 200 and no x-robots-tag, and
      // /wp-sitemap.xml advertised them (found 2026-11-30). They are not
      // content — /sample-page/ is the default WordPress placeholder and the
      // blog has never had a real post (every path already redirects), so
      // there is nothing to serve here and no subscriber for the feed.
      "/sample-page/": "https://lazynext.com/",
      "/feed/": "https://lazynext.com/",
      "/comments/feed/": "https://lazynext.com/",
      "/wp-sitemap": "https://lazynext.com/",
      "/wp-sitemap.xml": "https://lazynext.com/",
      "/sitemap.xml": "https://lazynext.com/",
    };

    // WordPress also emits sitemap children (wp-sitemap-posts-post-1.xml,
    // wp-sitemap-taxonomies-*, wp-sitemap-users-*). Listing them here by exact
    // path would rot the moment WordPress adds one, so the whole family is
    // matched by prefix below.
    const WP_SITEMAP_PREFIX = "/wp-sitemap";
    const target =
      REDIRECTS[url.pathname] ??
      (url.pathname.startsWith(WP_SITEMAP_PREFIX) ? "https://lazynext.com/" : undefined);
    if (target && (req.method === "GET" || req.method === "HEAD")) {
      // A human/browser gets the redirect; a crawler gets the same 301 plus an
      // explicit noindex so this host leaves the index cleanly.
      return new Response(null, {
        status: 301,
        headers: {
          location: target,
          "cache-control": "public, max-age=3600",
          "x-robots-tag": "noindex, nofollow",
        },
      });
    }

    if (url.pathname === "/__beacon") {
      // boot-stage telemetry from inside the container — start.sh PUTs its
      // stage here so we can see where boot dies on cold start.
      const s = url.searchParams.get("s") || "?";
      await env.EPHEMERAL.put("wpboot:last", s, { expirationTtl: 3600 });
      await env.EPHEMERAL.put(`wpboot:${s}`, new Date().toISOString(), { expirationTtl: 3600 });
      return new Response("ok");
    }

    // This blog is a REDIRECT SHELL, not a content site. Every real path was
    // moved to the apex (the container has no durable storage, so posts
    // published here are lost on the next cold boot — confirmed twice on
    // 2026-11-06). What remained was Googlebot crawling the / (or any other
    // path), hitting the ~20 s cold start, and recording "Server error (5xx)"
    // plus "Excluded by 'noindex' tag" — both are the designed warming page,
    // not a defect. Since nothing here is indexable, say so explicitly so
    // Search Console stops reporting an error class that can never be fixed
    // by a slow container boot.
    if (url.pathname === "/robots.txt") {
      return new Response(
        "# This host is a redirect shell: every content path 301s to lazynext.com.\n" +
          "# Nothing here is indexable, so crawling it only produces 5xx/noindex noise\n" +
          "# from the container's cold-start warming page.\n" +
          "User-agent: *\nDisallow: /\n",
        {
          status: 200,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "cache-control": "public, max-age=3600",
          },
        },
      );
    }
    // Diagnostics: rewrite to http before the DO — the container tunnel
    // speaks plain HTTP and newer runtimes reject https in the fetch init.
    if (url.searchParams.get("__echo") === "1") {
      url.protocol = "http:";
      req = new Request(url.toString(), req);
    }
    const id = env.WP.idFromName("singleton");
    const stub = env.WP.get(id);

    // Nothing on this host may be indexed. The shell redirects the paths we
    // know about, but WordPress still serves plenty of its own: /wp-login.php,
    // /category/*, /comments/feed/, /sitemap.xml (found 2026-11-30, all 200 with
    // no x-robots-tag). Enumerating them is a losing game — a WordPress upgrade
    // or a rewrite change adds more — so the header is applied to every
    // container response instead of per-path. robots.txt alone was not enough:
    // it carries an `Allow: /` earlier in the file, and RFC 9309 resolves an
    // equal-length Allow/Disallow tie in favour of allow, so Googlebot was free
    // to crawl whatever it liked here.
    const NOINDEX_UPSTREAM = (res: Response): Response => {
      const out = new Response(res.body, res);
      out.headers.set("x-robots-tag", "noindex, nofollow");
      return out;
    };

    const browserGet =
      (req.method === "GET" || req.method === "HEAD") &&
      (req.headers.get("accept") ?? "").includes("text/html");
    if (!browserGet) return stub.fetch(req).then(NOINDEX_UPSTREAM, () => new Response("upstream unavailable", { status: 502 }));
    const upstream = stub
      .fetch(req)
      .then(NOINDEX_UPSTREAM)
      .catch(() => new Response("upstream unavailable", { status: 502 }));
    const slow = new Promise<Response>((resolve) =>
      setTimeout(
        () =>
          resolve(
            new Response(WARMING_PAGE, {
              status: 503,
              headers: {
                "content-type": "text/html; charset=utf-8",
                "retry-after": "60",
                "cache-control": "no-store",
                // Belt and braces: even if a crawler ignores robots.txt, this
                // host must never be indexed (it is a redirect shell).
                "x-robots-tag": "noindex, nofollow",
              },
            }),
          ),
        20000,
      ),
    );
    return Promise.race([upstream, slow]);
  },
};
