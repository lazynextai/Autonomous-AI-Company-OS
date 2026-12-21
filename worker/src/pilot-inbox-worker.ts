// For an explicitly authorized, dedicated agency inbox only. Existing practice
// installations continue to use inbox-worker.ts without this private binding.
import { WorkerEntrypoint } from "cloudflare:workers";
import { reconcile, validRequest } from "./delivery/release-set";
import type { ReleaseRequest, StoredRecord } from "./delivery/release-set";
import { validWindow } from "./workspace/policy";
import type { AgencyWindow } from "./workspace/policy";
export { default } from "./inbox-worker";

type Env = { INBOX_DB?: D1Database; RELEASE_WINDOW?: string; RELEASE_PLAN?: string };
type Approved = AgencyWindow & { destination: string };
type Plan = { planDigest: string; project: string; tickets: string[] };
type Recheck = AgencyWindow & { recheckRef: string };

function matchesPlan(raw: string | undefined, claimed: Plan, request: ReleaseRequest, window: Recheck) {
  if (!raw || raw.length > 1024) return false;
  const p = JSON.parse(raw);
  // Both custodians need the same explicit authorization for repeated reads.
  // A single original check never grants further access on refresh or export.
  return p?.format === "inbox-plan/2" && p.space === window.space &&
    p.allowRepeatedReads === true && typeof p.recheckRef === "string" &&
    /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,62}$/.test(p.recheckRef) && p.recheckRef === window.recheckRef &&
    p.release === request.release && p.destination === request.destination &&
    /^[a-f0-9]{64}$/.test(p.planDigest) && p.planDigest === claimed.planDigest &&
    /^LN-[a-f0-9]{32}$/.test(p.project) && p.project === claimed.project &&
    Array.isArray(p.tickets) && Array.isArray(claimed.tickets) &&
    p.tickets.length * 2 === request.attempts.length && p.tickets.length === claimed.tickets.length &&
    p.tickets.every((id: string, n: number) => typeof id === "string" &&
      /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(id) && id === claimed.tickets[n]) &&
    new Set([p.project, ...p.tickets].map(id => id.toLowerCase())).size === p.tickets.length + 1 &&
    Number.isSafeInteger(p.validFrom) && Number.isSafeInteger(p.expiresAt) &&
    p.validFrom > 0 && p.expiresAt > p.validFrom && p.expiresAt - p.validFrom <= 86400000 &&
    request.validUntil <= p.expiresAt && request.attempts.every(a => a.armedAt >= p.validFrom);
}

export class ReleaseRecords extends WorkerEntrypoint<Env> {
  // Never return traces, credentials, ids, addresses, responses or a raw row.
  async check(window: Recheck, request: ReleaseRequest, nonce: string, plan: Plan) {
    try {
      const raw = this.env.RELEASE_WINDOW;
      const db = this.env.INBOX_DB;
      if (!raw || raw.length > 1024 || !db) return null;
      const scope: Approved = JSON.parse(raw);
      const cutoff = Date.now();
      if (!validWindow(scope, cutoff) || !validWindow(window, cutoff) ||
          window.host !== scope.host || window.space !== scope.space || window.company !== scope.company ||
          window.start !== scope.start || window.end !== scope.end ||
          !validRequest(request, cutoff) || request.destination !== scope.destination ||
          !matchesPlan(this.env.RELEASE_PLAN, plan, request, window) ||
          request.validUntil > Date.parse(scope.end) ||
          request.attempts.some(p => p.armedAt < Date.parse(scope.start)) ||
          typeof nonce !== "string" || !/^[a-f0-9-]{36}$/.test(nonce)) return null;

      // Fetch only the approved references. Seven rows are already too many
      // for six attempts. Never join several independently successful reads.
      const keys = request.attempts.map(p => p.trace);
      const { results, success } = await db.prepare(
        "SELECT trace, event_id AS id, release, destination, created_at AS created, expires_at AS expires, recipient_check AS mapping " +
        "FROM test_records WHERE trace IN (" + keys.map(() => "?").join(",") + ") AND expires_at>? " +
        "ORDER BY trace, event_id LIMIT 7",
      ).bind(...keys, cutoff).all<StoredRecord>();
      const state = await reconcile(request, results, success && results.length < 7, cutoff);
      const until = Math.min(request.validUntil, ...results.map(r => r.expires));
      if (Date.now() >= until) return null;
      return { nonce, state, cutoff, until };
    } catch {
      return null;
    }
  }
}
