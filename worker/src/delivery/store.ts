import { actors, Invalid, requireThat, transition } from "./model";
import type { Action, Actor, Payload, Scope, Ticket } from "./model";

// Each tenant has its own binding. Also scope every key and read to the configured
// company so local tests and recovery tools cannot accidentally mix spaces.
export interface EventRow {
  space: string;
  ticket: string;
  revision: number;
  operation: string;
  action: Action;
  actor: Actor;
  at_ms: number;
  retain_until: number;
  request_hash: string;
  previous_hash: string;
  digest: string;
  snapshot: string;
}
export const snapshot = (row: EventRow): Ticket => JSON.parse(row.snapshot) as Ticket;
const encoder = new TextEncoder();
async function hash(values: unknown[]) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(values)));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}
function digest(e: Omit<EventRow, "digest">) {
  return hash([e.space, e.ticket, e.revision, e.operation, e.action, e.actor,
    e.at_ms, e.retain_until, e.request_hash, e.previous_hash, e.snapshot]);
}
async function verifyRow(row: EventRow) {
  requireThat(await digest(row) === row.digest, "Evidence integrity check failed. Suspend this pilot.", 409);
}
export async function current(db: D1Database, space: string, id: string, now: number) {
  const row = await db.prepare(
    "SELECT * FROM delivery_events WHERE space = ? AND ticket = ? ORDER BY revision DESC LIMIT 1",
  ).bind(space, id).first<EventRow>();
  if (row && row.retain_until <= now) throw new Invalid("Ticket has expired.", 410);
  if (row) await verifyRow(row);
  return row;
}

export async function list(db: D1Database, space: string, now: number, after: string) {
  const { results } = await db.prepare(
    `SELECT e.* FROM delivery_events AS e JOIN (
       SELECT ticket, MAX(revision) AS revision FROM delivery_events
       WHERE space = ? AND ticket > ? AND retain_until > ? GROUP BY ticket ORDER BY ticket LIMIT 51
     ) AS latest ON e.ticket = latest.ticket AND e.revision = latest.revision
     WHERE e.space = ? ORDER BY e.ticket`,
  ).bind(space, after, now, space).all<EventRow>();
  await Promise.all(results.map(verifyRow));
  return { rows: results.slice(0, 50), next: results.length > 50 ? results[49].ticket : null };
}

export async function history(db: D1Database, space: string, id: string, now: number) {
  const { results } = await db.prepare(
    "SELECT * FROM delivery_events WHERE space = ? AND ticket = ? AND retain_until > ? ORDER BY revision",
  ).bind(space, id, now).all<EventRow>();
  requireThat(results.length, "Ticket not found.", 404);
  await Promise.all(results.map(async (row, index) => {
    requireThat(row.revision === index + 1 && row.previous_hash === (results[index - 1]?.digest ?? ""),
      "Incomplete evidence chain. Suspend this pilot.", 409);
    await verifyRow(row);
  }));
  return results;
}

export async function usage(db: D1Database, space: string, now: number) {
  const value = await db.prepare(
    "SELECT COALESCE(SUM(claims),0) AS runs FROM delivery_meter WHERE space=? AND minute>=?",
  ).bind(space, Math.floor(now / 60000) - 1440).first<{ runs: number }>();
  return value?.runs ?? 0;
}

export async function apply(
  db: D1Database, scope: Scope, id: string, actor: Actor, action: Action, data: Payload,
  revision: number, operation: string, now: number, dailyLimit: number,
) {
  requireThat(actors[action] === actor, "This credential cannot perform the requested action.", 403);
  const requestHash = await hash([scope.space, id, actor, action, data, revision]);
  const prior = await db.prepare(
    "SELECT request_hash, revision FROM delivery_events WHERE space = ? AND operation = ? AND retain_until > ?",
  ).bind(scope.space, operation, now).first<EventRow>();
  if (prior) {
    requireThat(prior.request_hash === requestHash, "Operation already used for a different request.", 409);
    // Never hand out a second submission token, even on a byte-for-byte retry.
    requireThat(action !== "claim" && action !== "arm", "Already claimed. Do not submit again.", 409);
    return { revision: prior.revision, replay: true };
  }
  const row = await current(db, scope.space, id, now);
  requireThat(revision === (row?.revision ?? 0), "Ticket changed. Reload and review the latest evidence.", 409);
  requireThat(revision < 500 || action === "revoke", "Review limit reached. Start a new ticket.", 409);
  if (action === "accept" || action === "claim" || action === "authorize") await history(db, scope.space, id, now);
  const t = transition(row ? snapshot(row) : null, scope, action, data, now);
  if (action === "browser" || action === "accept") {
    // Check the runner's own account of the control against the approved
    // fields. This binds the evidence, it cannot prove that a runner is honest.
    const run = t.run!;
    const spec = t.spec;
    for (const { browser, width } of run.probes) {
      if (browser?.signal !== "confirmed") continue;
      const expected = await hash([run.tool!.runner, run.release, width, spec.form, spec.labels[browser.labelIndex!],
        spec.button, spec.confirmation, "/_lazynext/submit/" + spec.form, browser.stableMs, browser.displayWidths]);
      requireThat(expected === browser.fingerprint, "Control evidence does not match the approved release.");
    }
  }
  if (action === "authorize") {
    const old = await db.prepare(
      "SELECT 1 FROM delivery_events WHERE space=? AND ticket=? AND action='authorize' AND json_extract(snapshot,'$.run.permission')=? COLLATE NOCASE LIMIT 1",
    ).bind(scope.space, id, t.run!.permission).first();
    requireThat(!old, "Each release review requires a new permission reference.", 409);
  }
  const event = {
    space: scope.space, ticket: id, revision: revision + 1, operation, action, actor,
    at_ms: now, retain_until: t.retainUntil, request_hash: requestHash,
    previous_hash: row?.digest ?? "", snapshot: JSON.stringify(t),
  };
  const fingerprint = await digest(event);
  // One append guarded by the previous revision. Prevent a stale writer
  // resurrecting a purged record or a second claimant submitting again.
  const claimGuard = action === "claim" ? `
    AND (SELECT COALESCE(SUM(claims),0) FROM delivery_meter WHERE space=? AND minute>=?) < ?
    AND NOT EXISTS (
      SELECT 1 FROM delivery_events AS e WHERE e.space=? AND e.at_ms>? AND e.action IN ('claim','arm')
        AND json_extract(e.snapshot,'$.run.leaseUntil')>?
        AND NOT EXISTS (SELECT 1 FROM delivery_events n WHERE n.space=e.space AND n.ticket=e.ticket AND n.revision>e.revision)
    )` : "";
  const result = await db.prepare(
    `INSERT OR IGNORE INTO delivery_events
       (space,ticket,revision,operation,action,actor,at_ms,retain_until,request_hash,previous_hash,digest,snapshot)
     SELECT ?,?,?,?,?,?,?,?,?,?,?,?
     WHERE COALESCE((SELECT digest FROM delivery_events WHERE space=? AND ticket=?
                     ORDER BY revision DESC LIMIT 1), '') = ?` + claimGuard + " RETURNING revision",
  ).bind(scope.space, id, event.revision, operation, action, actor, now, event.retain_until,
    requestHash, event.previous_hash, fingerprint, event.snapshot, scope.space, id, event.previous_hash,
    ...(action === "claim" ? [scope.space, Math.floor(now / 60000) - 1440, dailyLimit, scope.space, now - 90000, now] : []))
    .first<{ revision: number }>();
  requireThat(result?.revision === event.revision, action === "claim"
    ? "Busy, run budget reached or stale claim. Review before retrying."
    : "Concurrent change. Read the current ticket before continuing.", 409);
  return { revision: event.revision, replay: false, ticket: t, digest: fingerprint };
}

export async function erase(db: D1Database, space: string, id: string, revision: number) {
  const [before, result, check] = await db.batch<{ remaining?: number; digest?: string }>([
    db.prepare("SELECT digest FROM delivery_events WHERE space=? AND ticket=? AND revision=? AND action='revoke'")
      .bind(space, id, revision),
    db.prepare(`DELETE FROM delivery_events WHERE space=? AND ticket=?
      AND EXISTS (SELECT 1 FROM delivery_events WHERE space=? AND ticket=? AND revision=? AND action='revoke')`
    ).bind(space, id, space, id, revision),
    db.prepare("SELECT COUNT(*) AS remaining FROM delivery_events WHERE space=? AND ticket=?").bind(space, id),
  ]);
  requireThat(result.meta.changes, "Revoke access first and confirm its revision.", 409);
  const head = before.results[0]?.digest;
  requireThat(head && check.results[0]?.remaining === 0, "Check remaining records with the owner.", 503);
  return { protocol: "control-erasure/1", revokedHead: head, deletedEvents: result.meta.changes,
    remaining: 0, checkedAt: Date.now() };
}

export async function expire(db: D1Database, space: string) {
  // Retention is fixed at proposal time, so a ticket's events expire together.
  await db.prepare("DELETE FROM delivery_events WHERE space = ? AND retain_until <= ?")
    .bind(space, Date.now()).run();
  await db.prepare("DELETE FROM delivery_meter WHERE space = ? AND minute < ?")
    .bind(space, Math.floor(Date.now() / 60000) - 1440).run();
}
