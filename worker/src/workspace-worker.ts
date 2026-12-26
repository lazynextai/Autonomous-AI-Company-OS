import { WorkerEntrypoint } from "cloudflare:workers";
import { body } from "./delivery/http";
import { Invalid, requireThat } from "./delivery/model";
import { actor, dashboard, enter, issueOwnerPass, revoke } from "./workspace/access";
import type { WorkspaceEnv } from "./workspace/access";
import { assist, meter, studioDraft } from "./workspace/assistant";
import type { Payload } from "./delivery/model";
import { accessMode, checkedAccess, guestLimit, workspaceOrigin } from "./workspace/policy";
import { exact } from "./workspace/model";
import { create, project, saveSpace, update } from "./workspace/store";
import { home, view } from "./workspace/views";
import { companyCopy, dayReview } from "./workspace/export";

// The public HTTP worker has no owner signup, email, credentials or dashboard
// access. Only the dashboard binds to this named entry point.
export class WorkspaceOwner extends WorkerEntrypoint<WorkspaceEnv> {
  async studio(data: Payload | null) {
    requireThat(this.env.WORKSPACE_MODE === "prepare", "Owner preparation only.", 403);
    if (data === null) return meter(this.env);
    try {
      return await studioDraft(this.env, data);
    } catch (e) {
      // No user text, company values or provider diagnostics leave this method.
      return { refused: e instanceof Invalid ? e.status : 503 };
    }
  }
  async open() {
    requireThat(this.env.WORKSPACE_MODE !== "agency", "Use the dedicated workspace.", 403);
    return issueOwnerPass(this.env.WORK_DB);
  }
  async openAgency(host: string) {
    // Permit the owner to recover records and close access even after expiry.
    requireThat(
      this.env.WORKSPACE_MODE === "agency" && workspaceOrigin(this.env) === "https://" + host,
      "Dedicated owner route is unavailable.",
      403,
    );
    return issueOwnerPass(this.env.WORK_DB);
  }
}

const protection = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow, noarchive",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
};
const response = (value: unknown, status = 200, extra?: Record<string, string>) =>
  Response.json(value, { status, headers: { ...protection, ...extra } });
const launch = {
  "access-control-allow-origin": dashboard,
  "access-control-allow-credentials": "true",
  vary: "Origin",
};
const files = new Set([
  "/",
  "/app.js",
  "/ui.js",
  "/jobs.js",
  "/board.js",
  "/decisions.js",
  "/toolhash.js",
  "/brief.js",
  "/goals.js",
  "/ready.js",
  "/style.css",
  "/mark.png",
  "/robots.txt",
]);

async function handle(req: Request, env: WorkspaceEnv) {
  const url = new URL(req.url),
    path = url.pathname,
    method = req.method;
  const origin = workspaceOrigin(env);
  requireThat(url.origin === origin && !url.search, "Page unavailable.", 404);
  const read = method === "GET";
  if (files.has(path) && (read || method === "HEAD")) {
    const asset = await env.ASSETS.fetch(req);
    const headers = new Headers(asset.headers);
    for (const [key, value] of Object.entries(protection)) headers.set(key, value);
    return new Response(asset.body, { status: asset.status, headers });
  }
  requireThat(path.startsWith("/api/"), "Page unavailable.", 404);
  requireThat(read || method === "POST", "Unsupported method.", 405);
  requireThat(env.WORK_DB, "Workspace is unavailable.", 503);
  const db = env.WORK_DB;
  if (env.WORKSPACE_MODE === "agency") env = await checkedAccess(env);
  if (path === "/api/availability" && read) return response({ mode: accessMode(env) });
  const site = req.headers.get("sec-fetch-site");
  if (path === "/api/open") {
    requireThat(
      !read &&
        req.headers.get("origin") === dashboard &&
        (!site || site === "same-site") &&
        req.headers.get("content-type")?.split(";")[0] === "text/plain",
      "Use the owner dashboard.",
      403,
    );
    // Simple POST with a fixed origin. No code in a URL, referrer or storage.
    const data = await body(new Request(req, { headers: { "content-type": "application/json" } }));
    const value = await enter(db, data, true);
    return response({ ok: true }, 200, { ...launch, "set-cookie": value });
  }
  requireThat(
    !site || site === "same-origin" || (read && site === "none"),
    "Open the workspace directly.",
    403,
  );
  if (!read) {
    requireThat(req.headers.get("origin") === origin, "Use the workspace directly.", 403);
    if (path === "/api/join") {
      const until = guestLimit(env);
      return response({ ok: true }, 200, { "set-cookie": await enter(db, await body(req), false, until) });
    }
    if (path === "/api/logout" || path === "/api/logout-all") {
      exact(await body(req));
      return response({ ok: true }, 200, { "set-cookie": await revoke(db, req, path === "/api/logout-all") });
    }
  }
  const user = await actor(req, db);
  if (user.role !== "owner") {
    guestLimit(env);
    if (read && path === "/api/home") await project(env, user, user.project!);
  }
  if (read && path === "/api/home") return response(await home(env, user));
  const tool = /^\/api\/tools\/(decisions|monthly|observer)$/.exec(path);
  if (read && tool) {
    requireThat(user.role === "owner" && env.WORKSPACE_MODE === "prepare", "Owner preparation only.", 403);
    // Static blank editions only. No data, cookies or credentials go to the asset store.
    const asset = await env.ASSETS.fetch(new Request(new URL("/" + tool[1] + ".txt", origin)));
    requireThat(asset.status === 200 && asset.headers.get("content-type")?.startsWith("text/plain"),
      "Tool unavailable.", 503);
    return new Response(asset.body, { headers: {
      ...protection,
      "content-type": "application/octet-stream",
      "content-disposition": 'attachment; filename="Lazynext-' + tool[1] + '.html"',
    } });
  }
  const activity = /^\/api\/spaces\/(LN-[a-f0-9]{32})\/today$/.exec(path);
  if (read && activity) return response(await dayReview(env,user,activity[1]));
  const snapshot = /^\/api\/spaces\/(LN-[a-f0-9]{32})\/archive$/.exec(path);
  if (read && snapshot) return response(await companyCopy(env, user, snapshot[1]), 200, {
    "content-disposition": 'attachment; filename="lazynext-company.json"',
  });
  if (!read && path === "/api/jobs") return response(await create(env, user, await body(req)), 201);
  const company = /^\/api\/spaces(?:\/(LN-[a-f0-9]{32}))?$/.exec(path);
  if (!read && company) {
    const data = await body(req);
    if (env.WORKSPACE_MODE === "agency")
      requireThat(
        !!env.PILOT_COMPANY &&
          company[1] === env.PILOT_COMPANY &&
          (data.action === "erase" || accessMode(env) === "agency"),
        "Use the dedicated agency only.",
        403,
      );
    return response(await saveSpace(db, user, data, company[1]), company[1] ? 200 : 201);
  }
  const job = /^\/api\/jobs\/(LN-[a-f0-9]{32})(?:\/(assist|handover|archive))?$/.exec(path);
  if (job) {
    const [, id, area] = job;
    if (read && (area === "archive" || area === "handover")) {
      return response(await view(env, user, id, area), 200, {
        "content-disposition": 'attachment; filename="lazynext-' + area + "-" + id + '.json"',
      });
    }
    if (read && !area) return response(await view(env, user, id, "job"));
    if (!read && !area) return response(await update(env, user, id, await body(req)));
    if (!read && area === "assist") {
      const result = await assist(env, user, id, await body(req));
      return response(result, result.error ? 502 : 200);
    }
  }
  throw new Invalid("Unknown operation.", 404);
}

export default {
  async fetch(req: Request, env: WorkspaceEnv) {
    try {
      return await handle(req, env);
    } catch (e) {
      const message =
        e instanceof Invalid
          ? e.message
          : "The workspace could not confirm this change. Refresh before retrying.";
      return response({ error: message }, e instanceof Invalid ? e.status : 503);
    }
  },
} satisfies ExportedHandler<WorkspaceEnv>;
