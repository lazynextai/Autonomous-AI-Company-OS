/**
 * Reconcile all approved attempts against one bounded reading at handover.
 * The observer compares business records locally. Only an outcome and a count
 * may cross the private service boundary. Never infer an inbox from page text.
 */
import type { RecipientCheck } from "./recipient";
export type ExpectedAttempt = {
  trace: string;
  digest: string;
  armedAt: number;
  observedAt: number;
};
export type ReleaseRequest = {
  release: string;
  destination: string;
  attempts: ExpectedAttempt[];
  asOf: number;
  validUntil: number;
};
export type StoredRecord = {
  trace: string;
  id: string;
  release: string;
  destination: string;
  created: number;
  expires: number;
  mapping: RecipientCheck;
};
export const releaseOutcomes = [
  "aligned", "unavailable", "incomplete", "missing", "duplicate", "shared", "misrouted", "changed", "timing",
  "recipient", "unverified", "retry_conflict",
] as const;
export type Outcome = (typeof releaseOutcomes)[number];
export type SetCheck = { state: Outcome; attempts: number };
const code = (s: unknown) => typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(s);
const trace = (s: unknown) => typeof s === "string" && /^[a-f0-9]{32}$/.test(s);
const time = (v: number) => Number.isSafeInteger(v) && v > 0;

// Validate before building the query, including on the independent reader.
export function validRequest(value: ReleaseRequest, now: number) {
  return !!(value && time(now) && code(value.release) && code(value.destination) &&
    time(value.asOf) && time(value.validUntil) && value.asOf <= now && now < value.validUntil &&
    value.validUntil - value.asOf <= 86400000 &&
    Array.isArray(value.attempts) && [2, 4, 6].includes(value.attempts.length) &&
    value.attempts.every(p => p && trace(p.trace) && typeof p.digest === "string" &&
      /^[a-f0-9]{64}$/.test(p.digest) && time(p.armedAt) && time(p.observedAt) &&
      p.armedAt <= p.observedAt && p.observedAt <= value.asOf) &&
    new Set(value.attempts.map(p => p.trace)).size === value.attempts.length);
}

// Same pair/2 representation as verification.receipts.inspect_events for one match.
// The trace is part of the digest, so compare bare ids separately for reuse.
export async function singleReceipt(row: StoredRecord) {
  const bytes = new TextEncoder().encode(JSON.stringify([
    "pair/2", row.trace, [[row.id, row.destination, row.release, row.created, row.expires, row.mapping]],
  ]));
  const sum = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(sum), b => b.toString(16).padStart(2, "0")).join("");
}

export async function reconcile(
  request: ReleaseRequest, records: StoredRecord[], complete: boolean, now: number,
): Promise<Outcome> {
  if (!validRequest(request, now) || complete !== true || !Array.isArray(records) || records.length > 6)
    return "incomplete";
  const expected = new Map(request.attempts.map(p => [p.trace, p]));
  const matches = new Map<string, StoredRecord>();
  const used = new Set<string>();
  for (const row of records) {
    if (!row || !expected.has(row.trace) || !code(row.id) || !code(row.release) ||
        !code(row.destination) || !time(row.created) || !time(row.expires) ||
        row.created > now || row.expires <= now || row.expires <= row.created) return "incomplete";
    if (row.release !== request.release || row.destination !== request.destination) return "misrouted";
    if (matches.has(row.trace)) return "duplicate";
    if (used.has(row.id)) return "shared";
    used.add(row.id);
    matches.set(row.trace, row);
  }
  if (matches.size !== expected.size) return "missing";
  for (const p of request.attempts) {
    const row = matches.get(p.trace)!;
    // A re-created row with the old id still needs review. Reject earlier
    // rows and clocks that cannot establish the order of events as well.
    if (row.created < p.armedAt || row.created > p.observedAt) return "timing";
  }
  // A confirmed mix-up anywhere in the set is actionable even if an
  // earlier row did not supply enough information to compare addresses.
  if (records.some(r => r.mapping === "different")) return "recipient";
  if (records.some(r => r.mapping !== "matched")) return "unverified";
  for (const p of request.attempts) {
    if (p.digest !== await singleReceipt(matches.get(p.trace)!)) return "changed";
  }
  return "aligned";
}

/** A rejected attempt can leave every physical field unchanged. The warning
 * and records must come from the same list reading. */
export function reviewSnapshot(
  request: ReleaseRequest,
  reading: { records: StoredRecord[]; conflicts: Set<string>; complete: boolean },
  at: number,
): Promise<Outcome> {
  if (reading.conflicts.size) return Promise.resolve("retry_conflict");
  return reconcile(request, reading.records, reading.complete, at);
}
