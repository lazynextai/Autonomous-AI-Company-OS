/**
 * Client-controlled test destination. The preview can deliver a record here,
 * but cannot query or delete records. The observer can inspect one trace
 * for cleanup or request one consistent reading of a specific pair.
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

// A short-lived marker prevents an in-flight retry from recreating an erased
// record. Keep only a digest of the random test trace. This is not a permanent
// deletion register and cannot prevent imports from old database snapshots.
async function marker(trace: string) {
  const value = new TextEncoder().encode("test-inbox/closed/" + trace);
  const sum = await crypto.subtle.digest("SHA-256", value);
  return Array.from(new Uint8Array(sum), b => b.toString(16).padStart(2, "0")).join("");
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

async function removeExpired(db: D1Database, now: number) {
  await db.batch([
    db.prepare("DELETE FROM test_records WHERE expires_at<=?").bind(now),
    db.prepare("DELETE FROM closed_test_traces WHERE expires_at<=?").bind(now),
  ]);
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
    const closed = await marker(b.trace);
    // Idle practice installations may have no timer. Only authorized writes
    // perform catch-up cleanup. Reading a receipt always stays read-only.
    await removeExpired(db, now);
    const row = await db.prepare(
      `INSERT OR IGNORE INTO test_records(event_id,trace,destination,release,created_at,expires_at)
       SELECT ?,?,?,?,?,?
       WHERE NOT EXISTS (SELECT 1 FROM closed_test_traces WHERE trace_digest=? AND expires_at>?)
       RETURNING event_id`,
    ).bind(id, b.trace, destination, release, now, now + days * 86400000, closed, now).first();
    if (!row) {
      requireThat(!await db.prepare("SELECT 1 FROM closed_test_traces WHERE trace_digest=? AND expires_at>?")
        .bind(closed, now).first(), "This test has been erased. Do not retry.", 410);
      const replay = await db.prepare(
        "SELECT 1 FROM test_records WHERE event_id=? AND trace=? AND destination=? AND release=? AND expires_at>?",
      ).bind(id, b.trace, destination, release, now).first();
      requireThat(replay, "Record ID conflict.", 409);
    }
    return { saved: true, replay: !row };
  }
  if (url.pathname === "/observations") {
    requireThat(actor === "reader", "A read-only credential is required.", 403);
    requireThat(req.method === "POST", "POST required.", 405);
    const input = await body(req);
    const traces = input.traces;
    requireThat(Object.keys(input).length === 1 && Array.isArray(traces) && traces.length === 2 &&
      traces.every(t => typeof t === "string" && /^[0-9a-f]{32}$/.test(t)) && traces[0] !== traces[1],
      "Provide exactly two distinct test references.");
    // Use one statement and one expiry cutoff for both attempts. A new arrival
    // or erasure between two independent reads must not manufacture a pass.
    const { results } = await db.prepare(
      "SELECT trace, event_id AS id, destination, release FROM test_records " +
      "WHERE trace IN (?, ?) AND expires_at>? ORDER BY trace, event_id LIMIT 513",
    ).bind(traces[0], traces[1], Date.now())
      .all<{ trace: string; id: string; destination: string; release: string }>();
    const probes = traces.map(trace => {
      const events = results.filter(r => r.trace === trace)
        .map(({ id, destination, release }) => ({ id, destination, release }));
      const complete = results.length < 513 && events.length <= 256;
      return { trace, complete, events: complete ? events : [] };
    });
    return { policy: "pair/1", probes };
  }
  const parts = /^\/receipts\/([0-9a-f]{32})$/.exec(url.pathname);
  requireThat(parts, "Unknown receipt.", 404);
  const trace = parts[1];
  if (req.method === "DELETE") {
    requireThat(actor === "eraser", "An erasure credential is required.", 403);
    requireThat(req.headers.get("x-confirm-trace") === trace, "Confirm the exact test trace.");
    const now = Date.now();
    const closed = await marker(trace);
    // The marker, deletion and immediate count commit together. Repeating an
    // erasure within the window never extends retention.
    const [, removed, checked] = await db.batch<{ remaining: number; until_ms: number }>([
      db.prepare(`INSERT INTO closed_test_traces(trace_digest,expires_at) VALUES(?,?)
        ON CONFLICT(trace_digest) DO UPDATE SET expires_at=excluded.expires_at
        WHERE closed_test_traces.expires_at<=?`).bind(closed, now + 86400000, now),
      db.prepare("DELETE FROM test_records WHERE trace=?").bind(trace),
      db.prepare(`SELECT (SELECT COUNT(*) FROM test_records WHERE trace=?) AS remaining,
        expires_at AS until_ms FROM closed_test_traces WHERE trace_digest=?`).bind(trace, closed),
    ]);
    const row = checked.results[0];
    requireThat(row?.remaining === 0 && typeof row.until_ms === "number", "Confirm cleanup separately.", 503);
    return { protocol: "inbox-erasure/1", marker: closed, deleted: removed.meta.changes,
      remaining: 0, checkedAt: now, retryBlockedUntil: row.until_ms };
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
    if (env.INBOX_DB) await removeExpired(env.INBOX_DB, Date.now());
  },
} satisfies ExportedHandler<Env>;
