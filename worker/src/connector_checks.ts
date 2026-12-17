/**
 * Plans are private, short-lived objects. A plan can contain credentials,
 * including a token in a Telegram or Discord path. Only return ReadResult
 * to callers. All destinations are literal provider or installation origins.
 */
type Fields = Record<string, unknown>;
type HeadersMap = Record<string, string>;
export type ReadScope = "account" | "resource" | "integration" | "profile" | "service";
export interface ReadPlan {
  scope: ReadScope;
  url: string;
  headers: HeadersMap;
  body?: string;
  auth?: () => Promise<string>;
  accept: (body: unknown) => boolean;
}
export interface ReadResult {
  ok: boolean;
  error: string | null;
  linked?: string[];
}

const fields = (o: unknown): Fields => o && typeof o === "object" && !Array.isArray(o) ? o as Fields : {};
const list = (o: unknown): unknown[] => Array.isArray(o) ? o : [];
const id = (x: unknown) => (typeof x === "string" && x.trim().length > 0) ||
  (typeof x === "number" && Number.isFinite(x) && x > 0);
const digits = (s: string) => /^\d{1,32}$/.test(s);
const hasId = (o: unknown) => id(fields(o).id);
const basic = (user: string, pass: string) => ({
  authorization: "Basic " + btoa(String.fromCharCode(...new TextEncoder().encode(user + ":" + pass))),
});
const bearer = (s: string) => ({ authorization: "Bearer " + s });
const jsonType = { "content-type": "application/json" };
const encoder = new TextEncoder();

async function sign(key: Uint8Array, text: string, hash: string) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, encoder.encode(text)));
}

export function isXAuth1Quad(cred: string): boolean {
  const parts = cred.split("|");
  return parts.length === 4 && parts.every(part => part.trim() !== "");
}

async function xReader(url: string, cred: string) {
  const escape = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, ch => "%" + ch.charCodeAt(0).toString(16).toUpperCase());
  const [ck, cs, at, ats] = cred.split("|");
  const params: HeadersMap = {
    oauth_consumer_key: ck, oauth_nonce: crypto.randomUUID().replace(/-/g, ""),
    oauth_signature_method: "HMAC-SHA1", oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    oauth_token: at, oauth_version: "1.0",
  };
  const pairs = Object.keys(params).sort().map(k => escape(k) + "=" + escape(params[k])).join("&");
  const bytes = await sign(encoder.encode(escape(cs) + "&" + escape(ats)), "GET&" + escape(url) + "&" + escape(pairs), "SHA-1");
  params.oauth_signature = btoa(String.fromCharCode(...bytes));
  return "OAuth " + Object.keys(params).sort().map(k => `${k}="${escape(params[k])}"`).join(", ");
}

async function ghostReader(kid: string, secret: string) {
  const encode = (v: string | Uint8Array) => btoa(String.fromCharCode(...(typeof v === "string" ? encoder.encode(v) : v)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const now = Math.floor(Date.now() / 1000);
  const text = encode(JSON.stringify({ alg: "HS256", typ: "JWT", kid })) + "." +
    encode(JSON.stringify({ iat: now, exp: now + 180, aud: "/admin/" }));
  const key = new Uint8Array(secret.match(/../g)!.map(h => parseInt(h, 16)));
  return "Ghost " + text + "." + encode(await sign(key, text, "SHA-256"));
}

const MAX = 256 * 1024;
async function readJson(response: Response): Promise<unknown> {
  if (!response.body) throw Error("Empty response");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let count = 0, body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((count += value.byteLength) > MAX) throw Error("Oversize response");
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
  }
}

// Use an existing grant only. The short-lived access token never leaves this
// invocation. There is no interactive login, grant change or credential write.
async function googleReader([refresh_token, client_id, client_secret]: string[]) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(7000),
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token, client_id, client_secret }),
  });
  if (!r.ok) {
    await r.body?.cancel();
    throw Error("Grant unavailable");
  }
  const token = fields(await readJson(r)).access_token;
  if (typeof token !== "string" || !token) throw Error("Grant unavailable");
  return "Bearer " + token;
}

export function isAuthenticated(plan: ReadPlan | null): boolean {
  return !!plan && plan.scope !== "profile" && plan.scope !== "service";
}

function integrations(body: unknown) {
  const obj = fields(body);
  return list(Array.isArray(body) ? body : obj.integrations ?? obj.accounts ?? obj.data);
}

function matchingTargets(body: unknown, targets: string) {
  const active = integrations(body).map(fields).filter(r => r.disabled !== true && r.active !== false && r.status !== "disconnected");
  return targets === "*" ? active.some(hasId) : targets.split(",").every(t => !!t.trim() && active.some(r => r.id === t.trim()));
}

/** Only catalogue ids cross the boundary, never handles, profiles or account IDs. */
function linkedServices(connector: string, body: unknown): string[] | undefined {
  if (!["postiz", "letmepost", "ayrshare"].includes(connector)) return;
  const aliases: Record<string, string> = {
    linkedin: "linkedin", "linkedin-page": "linkedin", tiktok: "tiktok", snapchat: "snapchat",
    viber: "viber", gmb: "gmb", gmbusiness: "gmb", googlebusiness: "gmb", googlebusinessprofile: "gmb",
    reddit: "reddit", medium: "medium", hashnode: "hashnode", bluesky: "bluesky",
    facebook: "facebook", twitter: "x", x: "x", instagram: "instagram", pinterest: "pinterest", youtube: "youtube",
  };
  const names = connector === "ayrshare" ? list(fields(body).activeSocialAccounts) :
    integrations(body).map(fields).filter(r => r.disabled !== true && r.active !== false && r.status !== "disconnected")
      .map(r => r.identifier ?? r.platform ?? r.provider);
  return [...new Set(names.flatMap(n => typeof n === "string" && Object.hasOwn(aliases, n.toLowerCase())
    ? [aliases[n.toLowerCase()]] : []))].sort();
}

export function probeFor(connector: string, cred: string): ReadPlan | null {
  if (!cred?.trim() || /[\r\n\0]/.test(cred) || cred.length > 16384 || cred === "ayrshare") return null;
  const [a, b = "", c = "", d = ""] = cred.split("|");
  const parts = cred.split(":");
  const [token, target = ""] = parts;
  const base = a.replace(/\/+$/, "");
  const read = (url: string, headers: HeadersMap, accept: ReadPlan["accept"], scope: ReadScope = "account"): ReadPlan =>
    ({ url, headers, accept, scope });
  switch (connector) {
    case "x": {
      const url = "https://api.x.com/2/users/me";
      if (cred.includes("|") && !isXAuth1Quad(cred)) return null;
      const plan = read(url, {}, o => hasId(fields(o).data));
      if (isXAuth1Quad(cred)) plan.auth = () => xReader(url, cred);
      else plan.headers = bearer(cred);
      return plan;
    }
    case "linkedin":
      return token ? read("https://api.linkedin.com/v2/userinfo", bearer(token), o => id(fields(o).sub)) : null;
    case "tiktok":
      return token ? read("https://open.tiktokapis.com/v2/user/info/?fields=open_id", bearer(token),
        o => fields(fields(o).error).code === "ok" && id(fields(fields(fields(o).data).user).open_id)) : null;
    case "snapchat":
      return parts.length === 2 && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(target) && token ? read(
        `https://businessapi.snapchat.com/v1/public_profiles/${target}`, bearer(token),
        o => fields(o).request_status === "SUCCESS" && list(fields(o).public_profiles).some(
          r => fields(fields(r).public_profile).id === target), "resource") : null;
    case "meta": case "facebook": case "instagram": case "whatsapp": case "threads": {
      if (!digits(target) || !token) return null;
      const resource = connector === "meta" ? "act_" + target : target;
      const origin = connector === "threads" ? "https://graph.threads.net/v1.0" : "https://graph.facebook.com/v25.0";
      return read(`${origin}/${resource}?fields=id`, bearer(token), o => String(fields(o).id) === resource, "resource");
    }
    case "bluesky":
      if (!/^[\w.-]+\.[a-z]{2,}$/i.test(token) || !target) return null;
      return read("https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=" + encodeURIComponent(token),
        {}, o => id(fields(o).did) && String(fields(o).handle).toLowerCase() === token.toLowerCase(), "profile");
    case "mastodon":
      return ["mstdn.social", "mastodon.social"].includes(token) && target ?
        read(`https://${token}/api/v1/accounts/verify_credentials`, bearer(target), hasId) : null;
    case "pinterest":
      return digits(target) && token ? read(`https://api.pinterest.com/v5/boards/${target}`,
        bearer(token), o => fields(o).id === target, "resource") : null;
    case "vk":
      return token && /^-?\d+$/.test(target) ? read("https://api.vk.com/method/users.get?v=5.199",
        bearer(token), o => !fields(o).error && list(fields(o).response).some(hasId)) : null;
    case "youtube": case "gmb": {
      const yt = connector === "youtube";
      const location = yt ? "" : /^accounts\/\d+\/(locations\/\d+)$/.exec(parts.pop() ?? "")?.[1];
      if ((!yt && !location) || parts.some(s => !s) ||
          (parts.length !== 1 && !(parts.length === 3 && token.startsWith("1//")))) return null;
      const p = yt ? read("https://www.googleapis.com/youtube/v3/channels?part=id&mine=true", {},
        o => list(fields(o).items).some(hasId), "resource") :
        read(`https://mybusinessbusinessinformation.googleapis.com/v1/${location}?readMask=name`, {},
          o => fields(o).name === location, "resource");
      if (parts.length === 3) p.auth = () => googleReader(parts);
      else p.headers = bearer(token);
      return p;
    }
    case "discord": {
      const hook = /^https:\/\/discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/(\d+)\/([\w.-]+)$/.exec(cred);
      return hook && ![".", ".."].includes(hook[2]) ?
        read(`https://discord.com/api/webhooks/${hook[1]}/${hook[2]}`, {}, o => fields(o).id === hook[1], "resource") : null;
    }
    case "slack":
      return /^xoxb-[\w-]+:[\w#-]+$/.test(cred) ?
        read("https://slack.com/api/auth.test", bearer(token), o => fields(o).ok === true && id(fields(o).user_id)) : null;
    case "telegram": {
      const m = /^(\d+:[a-zA-Z0-9_-]+):(?:-?\d+|@[a-zA-Z0-9_]+)$/.exec(cred);
      return m ? read(`https://api.telegram.org/bot${m[1]}/getMe`, {},
        o => fields(o).ok === true && fields(fields(o).result).is_bot === true &&
          String(fields(fields(o).result).id) === token) : null;
    }
    case "matrix":
      return base === "https://matrix.org" && b && c ? read("https://matrix.org/_matrix/client/v3/account/whoami",
        bearer(c), o => id(fields(o).user_id)) : null;
    case "mattermost":
      return cred.startsWith("https://mattermost.lazynext.com/hooks/") ?
        read("https://mattermost.lazynext.com/api/v4/system/ping", {}, o => fields(o).status === "OK", "service") : null;
    case "zulip":
      return base === "https://lazynext.zulipchat.com" && b && c ?
        read("https://lazynext.zulipchat.com/api/v1/users/me", basic(b, c),
          o => fields(o).result === "success" && id(fields(o).user_id)) : null;
    case "viber":
      return { ...read("https://chatapi.viber.com/pa/get_account_info", { ...jsonType, "x-viber-auth-token": cred },
        o => fields(o).status === 0 && id(fields(o).id)), body: "{}" };
    case "line":
      return read("https://api.line.me/v2/bot/info", bearer(cred), o => id(fields(o).userId));

    case "devto":
      return read("https://dev.to/api/users/me", { "api-key": cred, accept: "application/vnd.forem.api-v1+json" }, hasId);
    case "hashnode":
      // Older installations use a browser session. Never send it to GraphQL.
      if (!target || !token || token.includes(".")) return null;
      return { ...read("https://gql.hashnode.com/", { ...jsonType, ...bearer(token) },
        o => hasId(fields(fields(o).data).me)), body: JSON.stringify({ query: "query ReadIdentity { me { id } }" }) };
    case "wordpress":
      return base === "https://blog.lazynext.com" && b && c ?
        read("https://blog.lazynext.com/wp-json/wp/v2/users/me?_fields=id", basic(b, c), hasId) : null;
    case "github":
      return read("https://api.github.com/user", { ...bearer(cred), "user-agent": "lazynext-readiness-probe" }, hasId);
    case "gitlab":
      if (target && token !== "gitlab.com") return null;
      return read("https://gitlab.com/api/v4/user", { "private-token": target || token }, hasId);
    case "tumblr":
      return token && target ? read("https://api.tumblr.com/v2/user/info", bearer(token),
        o => fields(fields(o).meta).status === 200 && list(fields(fields(fields(o).response).user).blogs)
          .some(b => String(fields(b).name).toLowerCase() === target.toLowerCase().replace(/\.tumblr\.com$/, "")), "resource") : null;
    case "ghost": {
      const [kid, secret] = b.split(":");
      if (base !== "https://ghost.lazynext.com" || !/^[\da-f]{24}$/i.test(kid) || !/^[\da-f]{64}$/i.test(secret)) return null;
      return { ...read("https://ghost.lazynext.com/ghost/api/admin/posts/?limit=1&fields=id", {},
        o => Array.isArray(fields(o).posts) && !!fields(fields(o).meta).pagination, "integration"),
        auth: () => ghostReader(kid, secret) };
    }
    case "beehiiv":
      return token && /^pub_[\w-]+$/.test(target) ? read(`https://api.beehiiv.com/v2/publications/${target}`, bearer(token),
        o => fields(fields(o).data).id === target, "resource") : null;
    case "lemmy":
      return base === "https://lemmy.cafe" && /^[\w-]+$/.test(b) && c ?
        read("https://lemmy.cafe/api/v3/user?username=" + encodeURIComponent(b) + "&limit=1", {},
          o => fields(fields(fields(o).person_view).person).name === b, "profile") : null;
    case "listmonk":
      return base === "https://listmonk.lazynext.com" && b && c && digits(d) ?
        read(`https://listmonk.lazynext.com/api/lists/${d}`, basic(b, c), o => String(fields(fields(o).data).id) === d, "resource") : null;
    case "ayrshare":
      return read("https://api.ayrshare.com/api/user", bearer(cred), o => Array.isArray(fields(o).activeSocialAccounts));
    case "postiz": {
      const origin = (c || "https://api.postiz.com").replace(/\/+$/, "");
      if (!["https://postiz.lazynext.com/api", "https://api.postiz.com"].includes(origin) || !a || !b) return null;
      return read(origin + "/public/v1/integrations", { authorization: a }, o => matchingTargets(o, b), "integration");
    }
    case "letmepost":
      if ((c && c.replace(/\/+$/, "") !== "https://api.letmepost.dev") || !a || !b) return null;
      return read("https://api.letmepost.dev/v1/accounts", bearer(a), o => matchingTargets(o, b), "integration");
    case "buffer":
      if (!token || !target) return null;
      return { ...read("https://api.buffer.com", { ...jsonType, ...bearer(token) },
        o => list(fields(fields(fields(o).data).account).organizations).some(hasId)),
        body: JSON.stringify({ query: "query ReadOrganizations { account { organizations { id } } }" }) };
    case "twilio":
      return /^AC[a-fA-F0-9]{32}$/.test(token) && target ?
        read(`https://api.twilio.com/2010-04-01/Accounts/${token}.json`, basic(token, target),
          o => fields(o).sid === token && fields(o).status === "active") : null;
    case "brevo":
      return read("https://api.brevo.com/v3/account", { "api-key": cred, accept: "application/json" },
        o => id(fields(o).userId) || id(fields(o).email));
    case "signwell":
      return read("https://www.signwell.com/api/v1/me", { "x-api-key": cred.replace(/^test:/, "") },
        o => hasId(o) || id(fields(o).email) || hasId(fields(o).user));
    // Browser sessions, arbitrary incoming webhooks and signing keys have
    // no safe remote credential check. Never dereference a supplied URL.
    default: return null;
  }
}

export function setupReason(connector: string, cred: string | null): string | null {
  if (!cred) {
    switch (connector) {
      case "linkedin": return "Needs an approved LinkedIn application and an authorized company page role.";
      case "tiktok": return "Needs an approved TikTok application and an account grant for the required scopes.";
      case "snapchat": return "Needs approved Snap Public Profile API access, a profile ID and an OAuth grant.";
      case "viber": return "Needs a Viber business bot token issued through an approved partner.";
      default: return "No credential installed.";
    }
  }
  if (cred === "ayrshare") return "Delegated to Ayrshare. Check its linked accounts separately.";
  switch (connector) {
    case "bluesky": case "lemmy": return "Public profile only. The password is never submitted.";
    case "mattermost": return "Service reachability only. The incoming webhook is never called.";
    case "teams": case "webhook": return "Incoming destination. Only a hosted test receiver can be exercised here.";
    case "nostr": return "Signing key. Only isolated signing with a test key is allowed.";
    case "reddit": case "medium": case "hashnode": return "No supported API grant for this format. Browser sessions are never replayed.";
    case "slack": return "Use a bot token and channel for identity checks. Incoming hooks stay untouched.";
    default: return "Review the credential format, target ID and supported provider host.";
  }
}

export const readErrors = [
  "Token expired", "Authorization failed", "Insufficient scope", "Target unavailable",
  "Owner setup incomplete", "Read probe unavailable", "Unexpected identity response", "Provider rejected read",
  "Grant unavailable", "ECONNREFUSED", "Read timed out", "Unexpected read response",
] as const;

/** No response text, URLs, provider headers or thrown messages escape. */
export async function executeRead(connector: string, plan: ReadPlan): Promise<ReadResult> {
  try {
    const headers: HeadersMap = { "user-agent": "lazynext-readiness-probe", accept: "application/json", ...plan.headers };
    if (plan.auth) headers.authorization = await plan.auth();
    // The company containers can take tens of seconds to wake up. Keep
    // ordinary third-party requests on the shorter independent deadline.
    const cold = ["wordpress", "ghost", "postiz", "listmonk", "mattermost"].includes(connector)
      && new URL(plan.url).hostname.endsWith(".lazynext.com");
    const response = await fetch(plan.url, {
      method: plan.body ? "POST" : "GET", headers, body: plan.body,
      redirect: "manual", signal: AbortSignal.timeout(cold ? 75000 : 12000),
    });
    if (connector === "youtube" && response.status === 403) {
      const error = fields(fields(await readJson(response)).error);
      const scopes = list(error.errors).some(e => fields(e).reason === "insufficientPermissions") ||
        list(error.details).some(e => fields(e).reason === "ACCESS_TOKEN_SCOPE_INSUFFICIENT");
      return { ok: false, error: scopes ? "Insufficient scope" : "HTTP 403" };
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (connector === "ghost" && response.status === 401) {
        // A fresh instance can have no owner. Only consult the public status,
        // without forwarding the signed admin header or invoking setup.
        try {
          const setup = await fetch("https://ghost.lazynext.com/ghost/api/admin/authentication/setup/", {
            method: "GET", headers: { accept: "application/json" }, redirect: "manual",
            signal: AbortSignal.timeout(12000),
          });
          if (setup.ok) {
            const rows = list(fields(await readJson(setup)).setup);
            if (rows.length === 1 && fields(rows[0]).status === false)
              return { ok: false, error: "Owner setup incomplete" };
          } else await setup.body?.cancel().catch(() => {});
        } catch { /* Keep the original authentication error if status is unknown. */ }
      }
      if (connector === "listmonk" && (response.status === 400 || response.status === 404)) {
        // A missing list and rejected credentials need different recovery.
        // Verify account access without switching to a different mailing list.
        const catalog = await fetch("https://listmonk.lazynext.com/api/lists?per_page=1", {
          method: "GET", headers, redirect: "manual", signal: AbortSignal.timeout(12000),
        });
        if (catalog.ok && Array.isArray(fields(fields(await readJson(catalog)).data).results))
          return { ok: false, error: "Target unavailable" };
        if (!catalog.ok) await catalog.body?.cancel().catch(() => {});
      }
      return { ok: false, error: `HTTP ${response.status}` };
    }
    const body = await readJson(response);
    const obj = fields(body);
    if (connector === "vk" && fields(obj.error).error_code === 5)
      return { ok: false, error: /expired/i.test(String(fields(obj.error).error_msg)) ? "Token expired" : "Authorization failed" };
    if (["postiz", "letmepost"].includes(connector) && integrations(body).length && !plan.accept(body))
      return { ok: false, error: "Target unavailable" };
    if (list(obj.errors).length || obj.ok === false || (obj.error && connector !== "tiktok")) {
      return { ok: false, error: "Provider rejected read" };
    }
    if (!plan.accept(body)) return { ok: false, error: "Unexpected identity response" };
    return { ok: true, error: null, linked: linkedServices(connector, body) };
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") return { ok: false, error: "Read timed out" };
    if (error instanceof Error && error.message === "Grant unavailable") return { ok: false, error: "Grant unavailable" };
    if (error instanceof Error && error.message === "ECONNREFUSED") return { ok: false, error: "ECONNREFUSED" };
    return { ok: false, error: error instanceof SyntaxError ? "Unexpected read response" : "Read probe unavailable" };
  }
}
