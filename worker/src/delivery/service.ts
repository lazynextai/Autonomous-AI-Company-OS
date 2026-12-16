import { actors, code, compatible, effective, integer, Invalid, object, PROTOCOL, requireThat } from "./model";
import type { Action, Actor, Payload, Scope, Ticket } from "./model";
import { apply, current, erase, expire, history, list, snapshot, usage } from "./store";
import type { EventRow } from "./store";
import { guidance } from "./advice";

export interface DeliveryEnv {
  DELIVERY_DB?: D1Database;
  DELIVERY_OPERATOR_TOKEN?: string;
  DELIVERY_REVIEWER_TOKEN?: string;
  DELIVERY_BROWSER_TOKEN?: string;
  DELIVERY_RECEIPT_TOKEN?: string;
  DELIVERY_SPACE?: string;
  DELIVERY_MODE?: string;
  DELIVERY_PREVIEW_ORIGIN?: string;
  DELIVERY_DESTINATION?: string;
  DELIVERY_REVIEWER?: string;
  DELIVERY_WINDOW_SECONDS?: string;
  DELIVERY_RUN_LIMIT?: string;
}

const disabled = "No isolated delivery workspace is configured.";
function config(env: DeliveryEnv) {
  const db = env.DELIVERY_DB;
  const origin = env.DELIVERY_PREVIEW_ORIGIN;
  const mode = env.DELIVERY_MODE;
  const tokens = {
    operator: env.DELIVERY_OPERATOR_TOKEN, browser: env.DELIVERY_BROWSER_TOKEN,
    receiver: env.DELIVERY_RECEIPT_TOKEN, reviewer: env.DELIVERY_REVIEWER_TOKEN,
  };
  try {
    const keys = Object.values(tokens);
    requireThat(db && origin && (mode === "fixture" || mode === "pilot") &&
      new Set(keys).size === keys.length && keys.every(k => k && /^[a-zA-Z0-9_-]{40,128}$/.test(k)), disabled);
    const url = new URL(origin);
    requireThat(url.origin === origin && (mode === "fixture"
      ? url.protocol === "http:" && url.hostname === "127.0.0.1" && url.port
      : url.protocol === "https:" && url.hostname.includes(".") && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(url.hostname)), disabled);
    const scope: Scope = {
      origin, mode, space: code(env.DELIVERY_SPACE, "Space"),
      reviewer: code(env.DELIVERY_REVIEWER, "Reviewer"),
      destination: code(env.DELIVERY_DESTINATION, "Destination"),
      windowSeconds: integer(Number(env.DELIVERY_WINDOW_SECONDS), mode === "fixture" ? 1 : 5, 300, "Window seconds"),
    };
    const dailyLimit = integer(Number(env.DELIVERY_RUN_LIMIT), 1, 100, "Daily runs");
    return { db, scope, tokens, dailyLimit };
  } catch {
    throw new Invalid(disabled, 503);
  }
}
const encoder = new TextEncoder();
function authenticate(req: Request, tokens: Record<Actor, string | undefined>) {
  const supplied = req.headers.get("authorization");
  requireThat(supplied && supplied.length <= 135, "A delivery credential is required.", 401);
  const bytes = encoder.encode(supplied);
  let actor: Actor | undefined;
  for (const key of Object.keys(tokens) as Actor[]) {
    const expected = encoder.encode("Bearer " + tokens[key]);
    if (bytes.length === expected.length && crypto.subtle.timingSafeEqual(bytes, expected)) actor = key;
  }
  requireThat(actor, "Invalid delivery credential.", 401);
  return actor;
}
async function body(req: Request): Promise<Payload> {
  requireThat(req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json",
    "Use application/json.", 415);
  const reader = req.body?.getReader();
  requireThat(reader, "Missing command.");
  const buffer = new Uint8Array(16384);
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value.length + length > buffer.length) {
      await reader.cancel();
      throw new Invalid("Command too large.", 413);
    }
    buffer.set(value, length);
    length += value.length;
  }
  try {
    return object(JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(buffer.subarray(0, length))));
  } catch {
    throw new Invalid("Expected a JSON object.");
  }
}
function summary(row: EventRow, now: number) {
  const t = snapshot(row);
  return {
    id: row.ticket, revision: row.revision, updatedAt: row.at_ms, task: t.spec.task, kind: t.spec.kind,
    release: t.run?.release, attempts: t.attempts, maxRuns: t.spec.maxRuns,
    reopenCount: t.reopenCount, retainUntil: t.retainUntil, costs: t.costs, ...guidance(t, now),
  };
}
function observation(row: EventRow, t: Ticket, role: Actor, now: number) {
  const run = t.run;
  const status = effective(t, now);
  const common = { protocol: PROTOCOL, mode: t.spec.mode, space: row.space, id: row.ticket, status,
    revision: row.revision, run: run?.id, release: run?.release, expiresAt: run?.expiresAt, now };
  requireThat(run && status !== "revoked", "No active review.", 409);
  if (role === "browser") {
    requireThat(status === "authorized" || status === "running", "No available browser job.", 409);
    const { origin, path, form, labels, button, confirmation } = t.spec;
    return { ...common, origin, path, form, labels, button, confirmation, leaseUntil: run.leaseUntil };
  }
  requireThat(role === "receiver", "Observer credentials required.", 403);
  requireThat(["awaiting", "unknown", "verified", "accepted"].includes(status) &&
    !!run.observeAfter && !run.resolvedBy && (now < run.expiresAt || status === "accepted"),
    "No available observation.", 409);
  return { ...common, destination: t.spec.destination, reportedAt: run.reportedAt, observeAfter: run.observeAfter,
    probes: run.probes.map(({ width, trace }) => ({ width, trace })) };
}

function reviewDetails(t: Ticket, row: EventRow, now: number) {
  const { spec, run } = t;
  return {
    protocol: PROTOCOL, id: row.ticket, revision: row.revision, digest: row.digest, ...guidance(t, now),
    scope: spec, run: run?.id, release: run?.release, tool: run?.tool, reportedAt: run?.reportedAt, observedAt: run?.observedAt,
    expiresAt: run?.expiresAt, retainUntil: t.retainUntil, firstFailure: t.firstFailure,
    probes: run?.probes.map(({ width, browser, receipt }) => ({ width, browser, receipt })),
    repair: t.repair, review: t.review, reopenCount: t.reopenCount, lastAccepted: t.lastAccepted,
  };
}
async function route(req: Request, env: DeliveryEnv) {
  const { db, scope, tokens, dailyLimit } = config(env);
  const actor = authenticate(req, tokens);
  const now = Date.now();
  const url = new URL(req.url);
  const read = req.method === "GET" || req.method === "HEAD";
  const operator = actor === "operator";
  if (url.pathname === "/delivery/board") {
    requireThat(operator, "Operator credential required.", 403);
    requireThat(read, "Only GET and HEAD are supported.", 405);
    requireThat([...url.searchParams].every(([k]) => k === "after") && url.searchParams.getAll("after").length <= 1,
      "Unknown board filter.");
    const after = url.searchParams.has("after") ? code(url.searchParams.get("after"), "Cursor") : "";
    const { rows, next } = await list(db, scope.space, now, after);
    return { scope, now, next, dailyLimit, runs24h: await usage(db, scope.space, now), items: rows.map(row => summary(row, now)) };
  }
  requireThat(!url.search, "Unknown options.");
  const matched = /^\/delivery\/(tickets|export|jobs|review|erase)\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,62})$/.exec(url.pathname);
  requireThat(matched, "Unknown delivery route.", 404);
  const [, area, id] = matched;
  if (area === "erase") {
    requireThat(operator, "Operator credential required.", 403);
    requireThat(req.method === "POST", "Only POST is supported.", 405);
    const b = await body(req);
    requireThat(b.confirm === id && Object.keys(b).length === 2, "Confirm the issue identifier.");
    const revision = integer(b.revision, 1, 501, "Revision");
    return { deletedEvents: await erase(db, scope.space, id, revision) };
  }
  if (area === "tickets" && req.method === "POST") {
    const command = await body(req);
    requireThat(typeof command.action === "string" && Object.hasOwn(actors, command.action) &&
      Object.keys(command).length === 4, "Provide action, revision, operation and data.");
    const action = command.action as Action;
    requireThat(actors[action] === actor, "Wrong credential for this action.", 403);
    const op = code(command.operation, "Operation");
    requireThat(op.length >= 16, "Use a fresh operation identifier.");
    const result = await apply(db, scope, id, actor, action, object(command.data),
      integer(command.revision, 0, 500, "Revision"), op, Date.now(), dailyLimit);
    const answer = { revision: result.revision, replay: result.replay, digest: result.digest };
    if (action === "claim") return { ...answer, run: result.ticket!.run!.id, probes: result.ticket!.run!.probes };
    return answer;
  }
  requireThat(read, "Method not allowed.", 405);
  if (area === "jobs" || area === "review") {
    requireThat(area === "review" ? actor === "reviewer" : actor === "browser" || actor === "receiver",
      "Wrong reader role.", 403);
    const row = await current(db, scope.space, id, now);
    requireThat(row, "Ticket not found.", 404);
    const t = snapshot(row);
    requireThat(compatible(t.spec, scope) && t.status !== "revoked", "Inactive scope.", 410);
    return area === "review" ? reviewDetails(t, row, now) : observation(row, t, actor, now);
  }
  requireThat(operator, "Operator credential required.", 403);
  const rows = await history(db, scope.space, id, now);
  const row = rows[rows.length - 1];
  if (area === "export") return { protocol: PROTOCOL, exportedAt: now, space: scope.space, id, head: row.digest, events: rows };
  const t = snapshot(row);
  return {
    ...summary(row, now), current: t, compatible: compatible(t.spec, scope), digest: row.digest, now,
    events: rows.map(e => ({ at: e.at_ms, action: e.action, actor: e.actor, revision: e.revision, digest: e.digest })),
  };
}

export async function handleDelivery(req: Request, env: DeliveryEnv): Promise<Response> {
  const respond = (value: unknown, status: number) => new Response(req.method === "HEAD" ? null : JSON.stringify(value), {
    status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store, private",
      "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" },
  });
  try {
    return respond(await route(req, env), 200);
  } catch (e) {
    if (e instanceof Invalid) return respond({ error: e.message }, e.status);
    return respond({ error: "Could not confirm the operation. Refresh before retrying." }, 503);
  }
}
export async function expireDelivery(env: DeliveryEnv) {
  if (!env.DELIVERY_DB) return;
  // A disconnected runner or a rotated pilot secret must not disable deletion.
  await expire(env.DELIVERY_DB, code(env.DELIVERY_SPACE, "Space"));
}
