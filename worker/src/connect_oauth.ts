/**
 * Self-hosted OAuth connect layer — replaces hosted social aggregators.
 *
 *   GET /api/v1/connect/{id}/start     → 302 to the provider authorize URL
 *   GET /api/v1/connect/{id}/callback  → code exchange → conn:{id} cred write
 *
 * Per-platform app credentials live in KV as conn:{id}:app = "client_id[:secret]"
 * (Meta-family connectors fall back to shared conn:meta_app, Google-family to
 * conn:google_app — one app covers each vendor's product set). Raw OAuth
 * material (refresh token, expiry, resolved suffix) lives in conn:{id}:oauth so
 * the cron refresh sweep can renew tokens and rewrite conn:{id} in the flat
 * format callConnector already expects.
 */

import { json, sha256, type Env } from "./gateway";

interface Provider {
  authUrl: string;
  tokenUrl: string;
  scope: string;
  pkce?: boolean;                    // PKCE S256 (X requires it)
  basic?: boolean;                   // token request auths via Basic(client:secret)
  extraAuth?: Record<string, string>;
  refreshGrant?: "refresh_token" | "fb_exchange_token" | "refresh_access_token";
  appFallback?: string;              // shared app-cred key (meta_app / google_app)
}

export const OAUTH_CONNECTORS: Record<string, Provider> = {
  x: {
    authUrl: "https://x.com/i/oauth2/authorize", tokenUrl: "https://api.x.com/2/oauth2/token",
    scope: "tweet.read tweet.write users.read offline.access", pkce: true,
    // confidential apps must auth the token request via Basic(client:secret);
    // public clients (id only, no secret) stay body+PKCE.
    basic: true, refreshGrant: "refresh_token",
  },
  linkedin: {
    authUrl: "https://www.linkedin.com/oauth/v2/authorization",
    tokenUrl: "https://www.linkedin.com/oauth/v2/accessToken",
    scope: "openid profile email w_member_social w_organization_social rw_organization_admin",
    refreshGrant: "refresh_token",
  },
  facebook: {
    authUrl: "https://www.facebook.com/v25.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v25.0/oauth/access_token",
    scope: "pages_manage_posts pages_show_list pages_read_engagement business_management",
    refreshGrant: "fb_exchange_token", appFallback: "meta_app",
  },
  instagram: {
    authUrl: "https://www.facebook.com/v25.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v25.0/oauth/access_token",
    scope: "instagram_content_publish pages_show_list business_management",
    refreshGrant: "fb_exchange_token", appFallback: "meta_app",
  },
  threads: {
    authUrl: "https://www.threads.net/oauth/authorize",
    tokenUrl: "https://graph.threads.net/oauth/access_token",
    scope: "threads_basic threads_content_publish",
    refreshGrant: "refresh_access_token", appFallback: "meta_app",
  },
  meta: {
    authUrl: "https://www.facebook.com/v25.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v25.0/oauth/access_token",
    scope: "ads_management business_management",
    refreshGrant: "fb_exchange_token", appFallback: "meta_app",
  },
  whatsapp: {
    authUrl: "https://www.facebook.com/v25.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v25.0/oauth/access_token",
    scope: "whatsapp_business_messaging whatsapp_business_management business_management",
    refreshGrant: "fb_exchange_token", appFallback: "meta_app",
  },
  tumblr: {
    authUrl: "https://www.tumblr.com/oauth2/authorize",
    tokenUrl: "https://api.tumblr.com/v2/oauth2/token",
    scope: "basic write offline_access", refreshGrant: "refresh_token",
  },
  pinterest: {
    authUrl: "https://www.pinterest.com/oauth/",
    tokenUrl: "https://api.pinterest.com/v5/oauth/token",
    scope: "boards:read pins:write", basic: true,
    refreshGrant: "refresh_token",
  },
  youtube: {
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scope: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
    extraAuth: { access_type: "offline", prompt: "consent" },
    refreshGrant: "refresh_token", appFallback: "google_app",
  },
  gmb: {
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scope: "https://www.googleapis.com/auth/business.manage",
    extraAuth: { access_type: "offline", prompt: "consent" },
    refreshGrant: "refresh_token", appFallback: "google_app",
  },
  tiktok: {
    authUrl: "https://www.tiktok.com/v2/auth/authorize/",
    tokenUrl: "https://open.tiktokapis.com/v2/oauth/token/",
    scope: "user.info.basic,video.upload,video.publish", pkce: true,
    refreshGrant: "refresh_token",
  },
};

const DASHBOARD_OK = "https://dashboard.lazynext.com/settings?connected=";

function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function appCred(env: Env, id: string): Promise<{ id: string; secret: string } | null> {
  const p = OAUTH_CONNECTORS[id];
  const raw = (await env.EPHEMERAL.get(`conn:${id}:app`))
    ?? (p.appFallback ? await env.EPHEMERAL.get(`conn:${p.appFallback}`) : null);
  if (!raw) return null;
  const i = raw.indexOf(":");
  return i === -1 ? { id: raw, secret: "" } : { id: raw.slice(0, i), secret: raw.slice(i + 1) };
}

/** Admin auth for the connect start route. Accepts the internal API_TOKEN
 *  (dashboard proxy path) or an admin-scoped lzk_ key via Authorization /
 *  x-api-key header or ?key= — an invalid or non-admin credential fails. */
async function isAdminLzk(raw: string, env: Env): Promise<boolean> {
  if (!raw.startsWith("lzk_")) return false;
  const key = await env.DB.prepare(
    "SELECT scopes FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL",
  ).bind(await sha256(raw)).first<{ scopes: string }>();
  return !!key && key.scopes.split(",").map((s) => s.trim()).includes("admin");
}

async function startAuthed(req: Request, url: URL, env: Env): Promise<boolean> {
  const auth = req.headers.get("authorization") ?? "";
  if (auth && env.API_TOKEN && auth === `Bearer ${env.API_TOKEN}`) return true;
  if (auth.startsWith("Bearer ")) return isAdminLzk(auth.slice(7).trim(), env);
  const xk = req.headers.get("x-api-key");
  if (xk) return isAdminLzk(xk, env);
  return isAdminLzk(url.searchParams.get("key") ?? "", env);
}

export async function handleConnect(
  req: Request, env: Env, path: string, url: URL,
): Promise<Response> {
  const m = path.match(/^\/api\/v1\/connect\/([a-z]+)\/(start|callback)$/);
  if (!m || req.method !== "GET") return json({ error: "not found" }, 404);
  const [, id, phase] = m;
  const p = OAUTH_CONNECTORS[id];
  if (!Object.hasOwn(OAUTH_CONNECTORS, id)) return json({ error: `connector '${id}' has no OAuth flow — paste its credential in Settings` }, 404);
  // Pin the canonical domain: providers register exact redirect_uris, and the
  // callback only ever runs on this worker's public domain — internal callers
  // (dashboard svc proxy) reach us via the workers.dev hostname instead.
  const redirectUri = `https://ai-company.lazynext.com/api/v1/connect/${id}/callback`;

  if (phase === "start") {
    if (!(await startAuthed(req, url, env)))
      return json({ error: "admin key required — pass ?key=<lzk_admin> or Authorization: Bearer" }, 401);
    const app = await appCred(env, id);
    if (!app)
      return json({ error: `set conn:${p.appFallback ?? `${id}:app`} = "client_id[:client_secret]" in Settings first` }, 409);
    const state = b64url(crypto.getRandomValues(new Uint8Array(24)));
    const payload: Record<string, string> = { id };
    const params = new URLSearchParams({
      client_id: app.id, redirect_uri: redirectUri, response_type: "code",
      scope: p.scope, state, ...(p.extraAuth ?? {}),
    });
    if (id === "tiktok") { params.delete("client_id"); params.set("client_key", app.id); }
    if (p.pkce) {
      const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
      payload.verifier = verifier;
      const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
      params.set("code_challenge", challenge);
      params.set("code_challenge_method", "S256");
    }
    await env.EPHEMERAL.put(`oauth:state:${state}`, JSON.stringify(payload), { expirationTtl: 600 });
    const authorizeUrl = `${p.authUrl}?${params}`;
    // Header-auth API callers get the URL as JSON; browser ?key= links 302.
    if (req.headers.has("authorization")) return json({ authorize_url: authorizeUrl });
    return Response.redirect(authorizeUrl, 302);
  }

  // callback — public; the one-time state token is the authentication.
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const stored = await env.EPHEMERAL.get(`oauth:state:${state}`, "json") as Record<string, string> | null;
  if (!stored || stored.id !== id || !code)
    return json({ error: "invalid or expired state" }, 400);
  await env.EPHEMERAL.delete(`oauth:state:${state}`);
  const app = await appCred(env, id);
  if (!app) return json({ error: "app credential deleted mid-flow" }, 500);

  const body = new URLSearchParams({
    grant_type: "authorization_code", code, redirect_uri: redirectUri,
  });
  const useBasic = !!(p.basic && app.secret);
  if (id === "tiktok") { body.set("client_key", app.id); body.set("client_secret", app.secret); }
  else { body.set("client_id", app.id); if (app.secret && !useBasic) body.set("client_secret", app.secret); }
  if (p.pkce && stored.verifier) body.set("code_verifier", stored.verifier);
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (useBasic) headers.authorization = `Basic ${btoa(`${app.id}:${app.secret}`)}`;
  const tr = await fetch(p.tokenUrl, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(12000) });
  const tok = (await tr.json().catch(() => ({}))) as Record<string, unknown>;
  if (!tr.ok || !tok.access_token)
    return json({ error: `token exchange failed (HTTP ${tr.status})` }, 502);

  const cred = await resolveCred(env, id, String(tok.access_token));
  if (id === "tumblr" && !cred.suffix) return json({ error: "No primary Tumblr blog was available." }, 409);
  const oauth = {
    access_token: tok.access_token,
    refresh_token: tok.refresh_token ?? null,
    expires_at: tok.expires_in ? Date.now() + Number(tok.expires_in) * 1000 : null,
    cred_suffix: cred.suffix, obtained_at: Date.now(),
  };
  await env.EPHEMERAL.put(`conn:${id}`, cred.cred);
  await env.EPHEMERAL.put(`conn:${id}:oauth`, JSON.stringify(oauth));
  return Response.redirect(`${DASHBOARD_OK}${id}`, 302);
}

/** Turn a fresh access token into the flat conn:{id} string callConnector
 *  expects, resolving account/page/board ids through each provider's API. */
async function resolveCred(env: Env, id: string, token: string): Promise<{ cred: string; suffix: string }> {
  const auth = { authorization: `Bearer ${token}` };
  const get = async (u: string) => {
    const r = await fetch(u, { headers: auth, redirect: "manual", signal: AbortSignal.timeout(12000) });
    return r.ok ? ((await r.json().catch(() => ({}))) as Record<string, unknown>) : {};
  };
  switch (id) {
    case "facebook": {
      // exchange to a long-lived user token, then pick the first managed page.
      const pages = (await get("https://graph.facebook.com/v25.0/me/accounts?fields=id,access_token")).data as
        { id: string; access_token: string }[] | undefined;
      const page = pages?.[0];
      return page ? { cred: `${page.access_token}:${page.id}`, suffix: `:${page.id}` }
                  : { cred: token, suffix: "" };
    }
    case "instagram": {
      const pages = (await get("https://graph.facebook.com/v25.0/me/accounts?fields=id,access_token,instagram_business_account")).data as
        { id: string; access_token: string; instagram_business_account?: { id: string } }[] | undefined;
      for (const pg of pages ?? []) {
        if (pg.instagram_business_account?.id)
          return { cred: `${pg.access_token}:${pg.instagram_business_account.id}`, suffix: `:${pg.instagram_business_account.id}` };
      }
      return { cred: token, suffix: "" };
    }
    case "threads": {
      const me = await get("https://graph.threads.net/v1.0/me?fields=id");
      return me.id ? { cred: `${token}:${me.id}`, suffix: `:${me.id}` } : { cred: token, suffix: "" };
    }
    case "meta": {
      const accts = (await get("https://graph.facebook.com/v25.0/me/adaccounts?fields=id")).data as { id: string }[] | undefined;
      const act = accts?.[0]?.id?.replace(/^act_/, "") ?? "";
      return act ? { cred: `${token}:${act}`, suffix: `:${act}` } : { cred: token, suffix: "" };
    }
    case "whatsapp": {
      // WABA → phone_number_id resolution chain; falls back to bare token (the
      // adapter then tells the user to append ":<phone_number_id>").
      const biz = (await get("https://graph.facebook.com/v25.0/me/businesses?fields=id")).data as { id: string }[] | undefined;
      for (const b of biz ?? []) {
        const wabas = (await get(`https://graph.facebook.com/v25.0/${b.id}/owned_whatsapp_business_accounts?fields=id`)).data as { id: string }[] | undefined;
        for (const w of wabas ?? []) {
          const nums = (await get(`https://graph.facebook.com/v25.0/${w.id}/phone_numbers?fields=id`)).data as { id: string }[] | undefined;
          if (nums?.[0]?.id) return { cred: `${token}:${nums[0].id}`, suffix: `:${nums[0].id}` };
        }
      }
      return { cred: token, suffix: "" };
    }
    case "linkedin": {
      const me = await get("https://api.linkedin.com/v2/userinfo");
      const sub = String(me.sub ?? "");
      const urn = sub ? `urn:li:person:${sub}` : "";
      return urn ? { cred: `${token}:${urn}`, suffix: `:${urn}` } : { cred: token, suffix: "" };
    }
    case "tumblr": {
      const info = await get("https://api.tumblr.com/v2/user/info");
      const blogs = (info.response as { user?: { blogs?: { name?: string; primary?: boolean }[] } })?.user?.blogs;
      const blog = Array.isArray(blogs) && blogs.find(b => b.primary)?.name;
      const suffix = blog && /^[a-z0-9-]+$/i.test(blog) ? `:${blog}` : "";
      return { cred: token + suffix, suffix };
    }
    case "pinterest": {
      const boards = (await get("https://api.pinterest.com/v5/boards")).items as { id: string }[] | undefined;
      const board = boards?.[0]?.id ?? "";
      return board ? { cred: `${token}:${board}`, suffix: `:${board}` } : { cred: token, suffix: "" };
    }
    case "gmb": {
      const accts = (await get("https://mybusinessaccountmanagement.googleapis.com/v1/accounts")).accounts as { name: string }[] | undefined;
      const acct = accts?.[0]?.name ?? "";
      const locs = acct ? ((await get(`https://mybusinessbusinessinformation.googleapis.com/v1/${acct}/locations?readMask=name`)).locations as { name: string }[] | undefined) : undefined;
      const loc = locs?.[0]?.name ?? "";
      return acct && loc ? { cred: `${token}:${loc}`, suffix: `:${loc}` } : { cred: token, suffix: "" };
    }
    case "tiktok":
      // open_id comes back in the token response for tiktok — caller appends.
      return { cred: token, suffix: "" };
    case "x":
    case "youtube":
    default:
      return { cred: token, suffix: "" };
  }
}

/** Cron sweep: renew any conn:{id}:oauth token inside its expiry window and
 *  rewrite the flat conn:{id} cred with the preserved account suffix. */
export async function refreshConnectorTokens(env: Env): Promise<{ refreshed: string[]; failed: string[] }> {
  const out = { refreshed: [] as string[], failed: [] as string[] };
  for (const [id, p] of Object.entries(OAUTH_CONNECTORS)) {
    try {
      const raw = await env.EPHEMERAL.get(`conn:${id}:oauth`, "json") as Record<string, unknown> | null;
      if (!raw?.access_token) continue;
      const expires = Number(raw.expires_at ?? 0);
      const lifetime = expires - Number(raw.obtained_at ?? 0);
      // A fixed fourteen-day minimum refreshed hourly grants on every tick.
      // Reserve one cron interval for retries, capped at half the lifetime.
      const windowMs = Math.min(14 * 86400e3, lifetime / 2, Math.max(20 * 60e3, lifetime * 0.2));
      if (!Number.isFinite(expires) || expires <= 0 || Date.now() < expires - Math.max(0, windowMs)) continue;
      if (!raw.refresh_token && p.refreshGrant !== "fb_exchange_token" && p.refreshGrant !== "refresh_access_token") continue;
      const suffix = String(raw.cred_suffix ?? "");
      const installed = String(raw.access_token) + suffix;
      // Disconnects and manual replacements always win over old grant metadata.
      if (await env.EPHEMERAL.get(`conn:${id}`) !== installed) continue;
      const app = await appCred(env, id);
      if (!app) continue;
      let r: Response;
      if (id === "threads") {
        // Threads long-lived tokens refresh via GET on a dedicated endpoint
        // with grant th_refresh_token — not a POST to /oauth/access_token.
        r = await fetch(
          `https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token&access_token=${encodeURIComponent(String(raw.access_token))}`,
          { redirect: "manual", signal: AbortSignal.timeout(12000) },
        );
      } else {
        const grant = p.refreshGrant === "fb_exchange_token" ? "fb_exchange_token" : "refresh_token";
        const body = new URLSearchParams({ grant_type: grant });
        if (grant === "fb_exchange_token") {
          body.set("fb_exchange_token", String(raw.access_token));
          body.set("client_id", app.id); body.set("client_secret", app.secret);
        } else {
          body.set("refresh_token", String(raw.refresh_token));
          if (id === "tiktok") { body.set("client_key", app.id); body.set("client_secret", app.secret); }
          else if (!p.basic || !app.secret) { body.set("client_id", app.id); if (app.secret) body.set("client_secret", app.secret); }
        }
        const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
        if (p.basic && app.secret) headers.authorization = `Basic ${btoa(`${app.id}:${app.secret}`)}`;
        r = await fetch(p.tokenUrl, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(12000) });
      }
      const tok = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      if (!r.ok || typeof tok.access_token !== "string" || !tok.access_token) { out.failed.push(id); continue; }
      if (await env.EPHEMERAL.get(`conn:${id}`) !== installed) continue;
      const seconds = Number(tok.expires_in);
      const ttl = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : lifetime > 0 ? lifetime : 3600e3;
      await env.EPHEMERAL.put(`conn:${id}:oauth`, JSON.stringify({
        ...raw, access_token: tok.access_token,
        refresh_token: tok.refresh_token ?? raw.refresh_token,
        expires_at: Date.now() + ttl,
        obtained_at: Date.now(),
      }));
      await env.EPHEMERAL.put(`conn:${id}`, `${tok.access_token}${suffix}`);
      out.refreshed.push(id);
    } catch { out.failed.push(id); }
  }
  return out;
}
