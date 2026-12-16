/**
 * Client-controlled test destination. The preview can deliver a record here,
 * but cannot query or delete records. The observer can only read one trace.
 * This is the terminal sandbox inbox itself, never an echo of the browser.
 */
import { authenticate, body } from "./delivery/http";
import { code, Invalid, requireThat } from "./delivery/model";

interface Env {
  INBOX_DB?: D1Database;
  TEST_INBOX_WRITE_TOKEN?: string;
  TEST_INBOX_READ_TOKEN?: string;
  TEST_INBOX_ERASE_TOKEN?: string;
  TEST_INBOX_DAYS?: string;
}

function configure(env: Env) {
  const keys = { writer: env.TEST_INBOX_WRITE_TOKEN, reader: env.TEST_INBOX_READ_TOKEN, eraser: env.TEST_INBOX_ERASE_TOKEN };
  const values = Object.values(keys);
  const db = env.INBOX_DB;
  const days = Number(env.TEST_INBOX_DAYS);
  requireThat(db && values.every(k => k && /^[a-zA-Z0-9_-]{40,128}$/.test(k)) &&
    new Set(values).size === values.length && Number.isInteger(days) && days > 0 && days <= 14,
    "Test inbox unavailable.", 503);
  return { db, keys, days };
}

async function serve(req: Request, env: Env) {
  const { db, keys, days } = configure(env);
  const actor = authenticate(req, keys);
  const url = new URL(req.url);
  requireThat(!url.search, "No query parameters are permitted.");
  if (url.pathname === "/records") {
    requireThat(actor === "writer", "A test producer is required.", 403);
    requireThat(req.method === "POST", "POST required.", 405);
    const b = await body(req);
    requireThat(Object.keys(b).length === 4 && typeof b.trace === "string" && /^[0-9a-f]{32}$/.test(b.trace),
      "Provide only id, trace, destination and release.");
    const id = code(b.id, "Record");
    const release = code(b.release, "Release");
    const destination = code(b.destination, "Destination");
    const now = Date.now();
    const row = await db.prepare(
      "INSERT OR IGNORE INTO test_records(event_id,trace,destination,release,created_at,expires_at) VALUES(?,?,?,?,?,?) RETURNING event_id",
    ).bind(id, b.trace, destination, release, now, now + days * 86400000).first();
    if (!row) {
      const replay = await db.prepare(
        "SELECT 1 FROM test_records WHERE event_id=? AND trace=? AND destination=? AND release=? AND expires_at>?",
      ).bind(id, b.trace, destination, release, now).first();
      requireThat(replay, "Record ID conflict.", 409);
    }
    return { saved: true, replay: !row };
  }
  const parts = /^\/receipts\/([0-9a-f]{32})$/.exec(url.pathname);
  requireThat(parts, "Unknown receipt.", 404);
  const trace = parts[1];
  if (req.method === "DELETE") {
    requireThat(actor === "eraser", "An erasure credential is required.", 403);
    requireThat(req.headers.get("x-confirm-trace") === trace, "Confirm the exact test trace.");
    const r = await db.prepare("DELETE FROM test_records WHERE trace=?").bind(trace).run();
    return { deleted: r.meta.changes };
  }
  requireThat(actor === "reader", "A read-only credential is required.", 403);
  requireThat(req.method === "GET" || req.method === "HEAD", "GET or HEAD required.", 405);
  const { results } = await db.prepare(
    "SELECT event_id AS id, destination, release FROM test_records WHERE trace=? AND expires_at>? ORDER BY event_id LIMIT 257",
  ).bind(trace, Date.now()).all();
  return results.length >= 257 ? { trace, complete: false, events: [] } : { trace, complete: true, events: results };
}

export default {
  async fetch(req: Request, env: Env) {
    const answer = (value: unknown, status: number) => new Response(req.method === "HEAD" ? null : JSON.stringify(value), {
      status, headers: { "content-type": "application/json", "cache-control": "no-store, private", "x-robots-tag": "noindex",
        "x-content-type-options": "nosniff" },
    });
    try {
      return answer(await serve(req, env), 200);
    } catch (error) {
      if (error instanceof Invalid) return answer({ error: error.message }, error.status);
      return answer({ error: "Test inbox unavailable." }, 503);
    }
  },
  async scheduled(_event: ScheduledController, env: Env) {
    if (env.INBOX_DB) await env.INBOX_DB.prepare("DELETE FROM test_records WHERE expires_at<=?").bind(Date.now()).run();
  },
} satisfies ExportedHandler<Env>;
