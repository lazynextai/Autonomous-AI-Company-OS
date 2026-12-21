import type { StoredRecord } from "./release-set";

export function expiryStatements(db: D1Database, now: number) {
  return [
    db.prepare("DELETE FROM test_records WHERE expires_at<=?").bind(now),
    db.prepare("DELETE FROM closed_test_traces WHERE expires_at<=?").bind(now),
    db.prepare("DELETE FROM test_retry_conflicts WHERE expires_at<=?").bind(now),
  ];
}

/** One snapshot for the records and any failed attempts to reuse their ids.
 * Use the incoming test reference too. A collision can precede its first
 * accepted record. The second reference need not belong to this release. */
export async function readTestList(
  db: D1Database, keys: string[], cutoff: number, limit: 7 | 513,
) {
  if (![2, 4, 6].includes(keys.length)) throw Error("Unexpected number of tests.");
  const values = keys.map(() => "(?)").join(",");
  type Row = StoredRecord & { disputed: number; present: number };
  const { results, success } = await db.prepare(
    `WITH wanted(trace) AS (VALUES ${values})
     SELECT w.trace, r.event_id AS id, r.release, r.destination, r.created_at AS created,
       r.expires_at AS expires, r.recipient_check AS mapping,
       r.trace IS NOT NULL AS present, c.trace IS NOT NULL AS disputed
     FROM wanted AS w
     LEFT JOIN test_records AS r ON r.trace=w.trace AND r.expires_at>?
     LEFT JOIN test_retry_conflicts AS c ON c.trace=w.trace AND c.expires_at>?
     WHERE r.trace IS NOT NULL OR c.trace IS NOT NULL
     LIMIT ?`,
  ).bind(...keys, cutoff, cutoff, limit).all<Row>();
  const conflicts = new Set<string>();
  const records: StoredRecord[] = [];
  let complete = success === true && results.length < limit;
  for (const { present, disputed, ...row } of results) {
    if (disputed === 1) conflicts.add(row.trace);
    if (present === 1) records.push(row);
    if ((present !== 1 && present !== 0) || (disputed !== 0 && disputed !== 1) ||
        (present === 0 && disputed === 0) || !keys.includes(row.trace)) complete = false;
  }
  // The caller will hold any truncated result. Bound the sort as well as
  // the transfer. A long stream of duplicates must not force a full DB sort.
  records.sort((a,b) => a.trace < b.trace ? -1 : a.trace > b.trace ? 1 :
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return { records, conflicts, complete };
}
