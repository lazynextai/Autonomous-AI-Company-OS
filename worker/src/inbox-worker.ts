/**
 * Client-controlled test destination. The preview can deliver a record here,
 * but cannot query or delete records. The observer can inspect one trace
 * for cleanup or request one consistent reading of a specific pair.
 * This is the terminal sandbox inbox itself, never an echo of the browser.
 */
import { authenticate, body } from "./delivery/http";
import { expiryStatements, readTestList } from "./delivery/test-list";
import { recipientCheck } from "./delivery/recipient";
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

async function serve(req: Request, env: Env) {
  const { db, keys, days } = configure(env);
  const actor = authenticate(req, keys);
  const url = new URL(req.url);
  requireThat(!url.search, "No query parameters are permitted.");
  if (url.pathname === "/records") {
    requireThat(actor === "writer", "A test producer is required.", 403);
    requireThat(req.method === "POST", "POST required.", 405);
    const b = await body(req);
    const supplied = Object.hasOwn(b, "savedAlias");
    requireThat(Object.keys(b).length === (supplied ? 5 : 4) &&
      typeof b.trace === "string" && /^[0-9a-f]{32}$/.test(b.trace) &&
      (!supplied || (typeof b.savedAlias === "string" && /^[0-9a-f]{32}$/.test(b.savedAlias))),
      "Send only the record reference, trace, release, test list and optional synthetic alias.");
    const mapped = recipientCheck(b.trace, b.savedAlias);
    const id = code(b.id, "Record");
    const release = code(b.release, "Release");
    const destination = code(b.destination, "Destination");
    const now = Date.now();
    const closed = await marker(b.trace);
    const expires = now + days * 86400000;
    const open = "NOT EXISTS (SELECT 1 FROM closed_test_traces WHERE trace_digest=? AND expires_at>?)";
    // A conflict must change what the observer sees even if the writer does
    // not receive the response. Commit the record, warning and decision in
    // one transaction. A closed trace cannot affect any other test.
    const cleanup = expiryStatements(db, now);
    const changes = await db.batch<{ ok: number; open: number }>([
      ...cleanup,
      db.prepare(
        `INSERT OR IGNORE INTO test_records(event_id,trace,destination,release,created_at,expires_at,recipient_check)
         SELECT ?,?,?,?,?,?,? WHERE ${open}`,
      ).bind(id, b.trace, destination, release, now, expires, mapped, closed, now),
      // Mark both the original and incoming trace if they differ. Keep only
      // the first deadline. A later retry must never extend the warning.
      db.prepare(
        `WITH prior AS (
          SELECT trace, expires_at FROM test_records
          WHERE event_id=? AND (trace<>? OR destination<>? OR release<>?) AND ${open}
        )
        INSERT OR IGNORE INTO test_retry_conflicts(trace,expires_at)
          SELECT trace, expires_at FROM prior
          UNION ALL
          SELECT ?, COALESCE((SELECT MIN(expires_at) FROM test_records WHERE trace=?), ?)
          FROM prior WHERE trace<>?`,
      ).bind(id, b.trace, destination, release, closed, now, b.trace, b.trace, expires, b.trace),
      // An address change on an otherwise identical record can downgrade
      // that record but can never turn unknown evidence into a match.
      db.prepare(
        `UPDATE test_records SET recipient_check=CASE WHEN ?='different' THEN 'different' ELSE 'unverified' END
         WHERE event_id=? AND trace=? AND destination=? AND release=? AND expires_at>?
         AND recipient_check<>? AND recipient_check<>'different' AND ${open}`,
      ).bind(mapped, id, b.trace, destination, release, now, mapped, closed, now),
      db.prepare(
        `SELECT EXISTS(SELECT 1 FROM test_records WHERE event_id=? AND trace=? AND destination=?
         AND release=? AND expires_at>? AND recipient_check=?) AS ok, ${open} AS open`,
      ).bind(id, b.trace, destination, release, now, mapped, closed, now),
    ]);
    const [inserted, , downgraded, decision] = changes.slice(cleanup.length);
    requireThat(changes.every(change => change.success === true) && decision.results.length === 1,
      "Record status unknown. Reconcile this attempt.", 503);
    requireThat(decision.results[0].open === 1, "This test has been erased. Do not retry.", 410);
    requireThat(downgraded.meta.changes === 0, "The mapped test subscriber changed. Reconcile this attempt.", 409);
    requireThat(decision.results[0].ok === 1, "Record ID conflict.", 409);
    return { saved: true, replay: inserted.meta.changes === 0 };
  }
  if (url.pathname === "/observations") {
    requireThat(actor === "reader", "A read-only credential is required.", 403);
    requireThat(req.method === "POST", "POST required.", 405);
    const input = await body(req);
    const traces = input.traces;
    const mapped = input.policy === "pair/2";
    requireThat(Object.keys(input).length === (mapped ? 2 : 1) && Array.isArray(traces) && traces.length === 2 &&
      traces.every(t => typeof t === "string" && /^[0-9a-f]{32}$/.test(t)) && traces[0] !== traces[1],
      "Provide exactly two distinct test references.");
    // Use one statement and one expiry cutoff for both attempts. A new arrival
    // or erasure between two independent reads must not manufacture a pass.
    const { records, conflicts, complete: full } = await readTestList(db, traces, Date.now(), 513);
    const received = Date.now();
    const probes = traces.map(trace => {
      if (conflicts.has(trace)) return { trace, complete: false, events: [], retryConflict: true };
      const selected = records.filter(r => r.trace === trace);
      const events = selected.map(({ id, destination, release, created, expires, mapping }) => ({
        id, destination, release, ...(mapped ? { created, expires, mapping } : {}),
      }));
      // The compact practice reader cannot carry per-row address metadata.
      // Do not let stripping a mismatch or an unknown turn it into success.
      const complete = full && events.length <= 256 &&
        selected.every(row => row.created <= received && row.expires > received &&
          (mapped || row.mapping === "matched"));
      return { trace, complete, events: complete ? events : [] };
    });
    return { policy: mapped ? "pair/2" : "pair/1", probes };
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
    const [, removed, , checked] = await db.batch<{ remaining: number; until_ms: number }>([
      db.prepare(`INSERT INTO closed_test_traces(trace_digest,expires_at) VALUES(?,?)
        ON CONFLICT(trace_digest) DO UPDATE SET expires_at=excluded.expires_at
        WHERE closed_test_traces.expires_at<=?`).bind(closed, now + 86400000, now),
      db.prepare("DELETE FROM test_records WHERE trace=?").bind(trace),
      db.prepare("DELETE FROM test_retry_conflicts WHERE trace=?").bind(trace),
      db.prepare(`SELECT ((SELECT COUNT(*) FROM test_records WHERE trace=?) +
        (SELECT COUNT(*) FROM test_retry_conflicts WHERE trace=?)) AS remaining,
        expires_at AS until_ms FROM closed_test_traces WHERE trace_digest=?`).bind(trace, trace, closed),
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
    if (env.INBOX_DB) await env.INBOX_DB.batch(expiryStatements(env.INBOX_DB, Date.now()));
  },
} satisfies ExportedHandler<Env>;
