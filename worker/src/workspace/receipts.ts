// Only the private controllers import this module at runtime. Do not expose
// the control credentials, browser jobs or the test inbox to the workspace.
import { config } from "../delivery/service";
import type { DeliveryEnv } from "../delivery/service";
import { history, snapshot } from "../delivery/store";
import { compatible, currentEvidence, effective, verdict } from "../delivery/model";
import { releaseOutcomes, validRequest } from "../delivery/release-set";
import type { ExpectedAttempt, ReleaseRequest, SetCheck } from "../delivery/release-set";
import type { AgencyWindow } from "./policy";
import type { ReleaseRecords } from "../pilot-inbox-worker";

const valid = (s: string) => typeof s === "string" && /^LN-[a-f0-9]{32}$/.test(s);

export type PilotBinding = { company: string; scope: string; planDigest: string };
type LocalAttempt = ExpectedAttempt & { readUntil: number };
type ReadAccess = { window: AgencyWindow & { recheckRef: string }; reader?: Pick<ReleaseRecords, "check"> };
async function one(env: DeliveryEnv, project: string, ticket: string, now: number, pilot?: PilotBinding,
  attempts?: LocalAttempt[]) {
  const { scope, db } = config(env);
  if (!valid(project) || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(ticket) || ticket === project) return null;
  if (
    pilot
      ? scope.mode !== "pilot" ||
        scope.space !== pilot.scope ||
        !valid(pilot.company) ||
        !/^[a-f0-9]{64}$/.test(pilot.planDigest)
      : scope.mode !== "fixture"
  )
    return null;
  const events = await history(db, scope.space, ticket, now);
  const last = events[events.length - 1];
  const t = snapshot(last);
  const { spec, run, review } = t;
  if (!compatible(spec, scope) || spec.task !== project) return null;
  if (pilot && run?.readiness?.planDigest !== pilot.planDigest) return null;
  if (
    !pilot &&
    (spec.kind !== "newsletter" ||
      spec.form !== "newsletter" ||
      spec.path !== "/landing" ||
      spec.labels.length !== 1 ||
      spec.labels[0] !== "Email" ||
      spec.button !== "Subscribe" ||
      spec.confirmation !== "Subscribed")
  )
    return null;
  const status = effective(t, now);
  if (status === "expired" || status === "revoked") return null;
  const checks: { width: number; result: string; form?: number }[] =
    run?.probes.map((p) => ({ width: p.width, result: verdict(p, run.release, spec.mode === "pilot") })) ?? [];
  const passed = Boolean(
    run &&
      status === "accepted" &&
      review?.accepted &&
      currentEvidence(run, spec.mode) &&
      t.lastAccepted?.release === run.release &&
      run.observedAt &&
      run.reportedAt &&
      run.observedAt >= run.reportedAt &&
      (!pilot ||
        (t.costRun === run.id &&
          t.costs.recordedRuns === t.attempts &&
          review.visualReview &&
          run.readiness?.isolation &&
          run.readiness?.clearance &&
          run.readiness?.cleanup &&
          run.readiness.owner.toLowerCase() !== spec.reviewer.toLowerCase())) &&
      checks.every((c) => c.result === "pass"),
  );
  // This scope stays on the private controller. Never spread it onto a view,
  // signed version, download or failed result.
  if (pilot && passed && run && attempts) {
    for (const probe of run.probes) attempts.push({
      trace: probe.trace, digest: probe.receipt!.digest!, armedAt: probe.armedAt!,
      observedAt: run.observedAt!, readUntil: run.expiresAt,
    });
  }
  return {
    project,
    ticket,
    status,
    mode: scope.mode,
    release: run?.release ?? null,
    revision: last.revision,
    digest: last.digest,
    expires: t.retainUntil,
    checks,
    passed,
  };
}
// The full, independently checked set is installed privately after the offline
// review. No workspace role or request can choose the list of required forms.
type Pins = {
  format: string;
  project: string;
  planDigest: string;
  release: string;
  asOf: number;
  validUntil: number;
  required: number;
  heads: [string, string][];
};
export type ReceiptSummary = NonNullable<Awaited<ReturnType<typeof one>>> & { setCheck?: SetCheck };
export async function summarize(
  env: DeliveryEnv,
  project: string,
  ticket: string,
  now: number,
  pilot?: PilotBinding,
  review?: string,
  access?: ReadAccess,
): Promise<ReceiptSummary | null> {
  if (!valid(ticket)) return null;
  const attempts: LocalAttempt[] = [];
  const primary = await one(env, project, ticket, now, pilot, attempts);
  if (!pilot || !primary || !primary.passed) return primary;
  const hold = { ...primary, passed: false };
  if (!review || review.length > 2048) return hold;
  const pins: Pins = JSON.parse(review);
  if (
    pins.format !== "workspace-review/1" ||
    pins.project !== project ||
    pins.planDigest !== pilot.planDigest ||
    pins.release !== primary.release ||
    !Number.isSafeInteger(pins.asOf) ||
    !Number.isSafeInteger(pins.validUntil) ||
    pins.asOf > now ||
    now >= pins.validUntil ||
    pins.validUntil - pins.asOf > 86400000 ||
    !Array.isArray(pins.heads) ||
    pins.required !== pins.heads.length ||
    pins.heads.length < 1 ||
    pins.heads.length > 3 ||
    pins.heads.some(
      (pair) =>
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        typeof pair[0] !== "string" ||
        typeof pair[1] !== "string" ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(pair[0]) ||
        !/^[a-f0-9]{64}$/.test(pair[1]),
    ) ||
    pins.heads[0][0] !== ticket ||
    new Set([project, ...pins.heads.map(([id]) => id)].map((id) => id.toLowerCase())).size !==
      pins.heads.length + 1
  )
    return hold;
  const all = [primary];
  for (const [id] of pins.heads.slice(1)) {
    const extra = await one(env, project, id, now, pilot, attempts);
    if (!extra?.passed || extra.release !== primary.release) return hold;
    all.push(extra);
  }
  if (all.some((item, index) => item.digest !== pins.heads[index][1] || item.expires < pins.validUntil))
    return hold;
  const { db, scope } = config(env);
  const checks = all.flatMap((p, i) => p.checks.map((c) => ({ ...c, form: i + 1 })));
  const held = (state: SetCheck["state"]): ReceiptSummary => ({
    ...hold, checks, setCheck: { state, attempts: attempts.length },
  });
  if (!access?.reader || attempts.length !== pins.required * 2) return held("unavailable");
  const validUntil = Math.min(pins.validUntil, Date.parse(access.window.end), ...attempts.map(p => p.readUntil));
  const query: ReleaseRequest = {
    release: pins.release, destination: scope.destination, asOf: pins.asOf, validUntil,
    attempts: attempts.map(({ trace, digest, armedAt, observedAt }) => ({ trace, digest, armedAt, observedAt })),
  };
  const started = Date.now();
  if (!validRequest(query, started)) return held("incomplete");
  const nonce = crypto.randomUUID();
  const answer = await access.reader.check(access.window, query, nonce, {
    project, planDigest: pilot.planDigest, tickets: pins.heads.map(([id]) => id),
  }).catch(() => null);
  if (!answer || answer.nonce !== nonce || !releaseOutcomes.includes(answer.state) ||
      !Number.isSafeInteger(answer.cutoff) || !Number.isSafeInteger(answer.until) ||
      answer.cutoff < started || answer.cutoff > Date.now() ||
      answer.until > validUntil || answer.until <= Date.now()) return held("unavailable");
  if (answer.state !== "aligned") return held(answer.state);
  // Recheck every approval *after* the destination responds. A delayed result
  // cannot restore access withdrawn while that read was in flight.
  const current = await db.batch<{ digest: string; at_ms: number }>(
    pins.heads.map(([id]) =>
      db
        .prepare(
          "SELECT digest,at_ms FROM delivery_events WHERE space=? AND ticket=? ORDER BY revision DESC LIMIT 1",
        )
        .bind(scope.space, id),
    ),
  );
  if (
    current.length !== all.length || current.some(
      (item, i) =>
        !item.success || item.results?.[0]?.digest !== pins.heads[i][1] ||
        !Number.isSafeInteger(item.results[0].at_ms) || item.results[0].at_ms > pins.asOf,
    ) ||
    Date.now() >= answer.until || Date.now() < answer.cutoff || Date.now() - started > 10000
  )
    return held("unavailable");
  const value = new TextEncoder().encode(
    JSON.stringify(["release-set/1", pilot.planDigest, pins.release, pins.heads, pins.validUntil, answer.until]),
  );
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", value)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  return {
    ...primary,
    digest,
    expires: answer.until, checks, setCheck: { state: "aligned", attempts: attempts.length },
  };
}
