// Only the private controllers import this module at runtime. Do not expose
// the control credentials, browser jobs or the test inbox to the workspace.
import { config } from "../delivery/service";
import type { DeliveryEnv } from "../delivery/service";
import { history, snapshot } from "../delivery/store";
import { compatible, currentEvidence, effective, verdict } from "../delivery/model";

const valid = (s: string) => typeof s === "string" && /^LN-[a-f0-9]{32}$/.test(s);

export type PilotBinding = { company: string; scope: string; planDigest: string };
export async function summarize(
  env: DeliveryEnv,
  project: string,
  ticket: string,
  now: number,
  pilot?: PilotBinding,
) {
  const { scope, db } = config(env);
  if (!valid(project) || !valid(ticket) || ticket === project) return null;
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
  const checks = run?.probes.map((p) => ({ width: p.width, result: verdict(p, run.release) })) ?? [];
  const passed = Boolean(
    run &&
      status === "accepted" &&
      review?.accepted &&
      currentEvidence(run) &&
      t.lastAccepted?.release === run.release &&
      run.observedAt &&
      run.reportedAt &&
      run.observedAt >= run.reportedAt &&
      (!pilot ||
        (review.visualReview &&
          run.readiness?.isolation &&
          run.readiness?.clearance &&
          run.readiness?.cleanup &&
          run.readiness.owner.toLowerCase() !== spec.reviewer.toLowerCase())) &&
      checks.every((c) => c.result === "pass"),
  );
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
export type ReceiptSummary = NonNullable<Awaited<ReturnType<typeof summarize>>>;
