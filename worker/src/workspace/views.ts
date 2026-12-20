import { accessMode, guestJob } from "./policy";
import { lintCopy } from "../copygate";
import { requireThat } from "../delivery/model";
import { live, pilotCompany } from "./access";
import type { WorkspaceEnv } from "./access";
import { meter } from "./assistant";
import { allowed, hash, latest, locked, profiles, ready, suggested } from "./model";
import type { Actor, Project, Space } from "./model";
import type { ReceiptSummary } from "./receipts";
import { project, proofFor, spaceById } from "./store";

export async function home(env: WorkspaceEnv, user: Actor & { expires: number }) {
  const db = env.WORK_DB;
  const dedicated = env.WORKSPACE_MODE === "agency";
  const mode = accessMode(env);
  const account = {
    mode,
    dedicated,
    archived: dedicated && mode === "prepare",
    role: user.role,
    expires: user.expires,
    project: user.project,
  };
  if (user.role !== "owner") return { account };
  const space = dedicated ? env.PILOT_COMPANY : null;
  if (dedicated)
    requireThat(space && /^LN-[a-f0-9]{32}$/.test(space), "Check the dedicated installation.", 503);
  const [spaces, jobs] = await db.batch([
    db
      .prepare(
        "SELECT id,name,template,goal,revision FROM work_spaces WHERE (? IS NULL OR id=?) ORDER BY created,id",
      )
      .bind(space, space),
    db
      .prepare(
        "SELECT id,space,title,stage,kind,updated,due,minutes,cents,revision FROM work_projects WHERE (? IS NULL OR space=?) ORDER BY updated DESC,id",
      )
      .bind(space, space),
  ]);
  return {
    account,
    profiles,
    spaces: spaces.results,
    jobs: jobs.results,
    ai: await meter(env),
    pilotCompany: pilotCompany(env),
    guestEnd: pilotCompany(env) ? env.PILOT_END : null,
  };
}

function handover(p: Project, c: Space, proof: ReceiptSummary | null) {
  const v = latest(p);
  if (!v?.shared || !v.review?.approved || !["shared", "accepted"].includes(p.stage) || !ready(p, proof))
    return null;
  return {
    format: "lazynext-handover/1",
    ...(p.audience ? { audience: p.audience } : {}),
    company: c.name,
    job: p.id,
    version: v.number,
    revision: p.revision,
    status: p.stage,
    request: p.brief,
    scope: p.plan!.scope,
    work: v.draft,
    reviewedAt: v.review.at,
    sharedAt: v.shared,
    reviewedVersion: v.digest,
    response: v.response ? { at: v.response.at, note: v.response.note, accepted: v.response.accepted } : null,
    check: proof
      ? {
          mode: proof.mode === "fixture" ? "practice" : "pilot",
          release: proof.release,
          checks: proof.checks,
          ...(proof.mode === "pilot" ? { checkedTogether: proof.setCheck!.attempts } : {}),
          reference: proof.digest,
          expires: proof.expires,
        }
      : null,
    notice:
      proof?.mode === "pilot"
        ? "All approved test records matched in one reading when this copy was prepared. Later changes are possible. Check the current handover before relying on a saved copy. Live email and production remain untested."
        : proof
          ? "Practice form only. No customer website or live email delivery was tested."
          : p.audience
            ? "Internal practice record. No real customer approval, purchase or release is established."
            : "This is a record of a team review. External actions and claims have not been independently verified by Lazynext.",
  };
}

export async function view(
  env: WorkspaceEnv,
  user: Actor,
  id: string,
  format: "job" | "handover" | "archive",
) {
  const db = env.WORK_DB,
    p = await project(env, user, id);
  const c = await spaceById(db, p.space);
  const proof = await proofFor(env, p);
  const owner = user.role === "owner";
  const client = user.role === "client";
  const maker = user.role === "maker";
  const reviewer = user.role === "reviewer";
  const v = latest(p);
  // A revoked invitation must also stop a read delayed by the evidence check.
  // Read seats before checking liveness so no deferred call can leave a
  // participant with a handover assembled before the final access check.
  const seats = owner && format === "job" ? await db
    .prepare("SELECT role,phase,issued,expires FROM work_access WHERE project=? AND expires>?")
    .bind(id, Date.now())
    .all() : null;
  const stillLive = await db
    .prepare("SELECT 1 FROM work_projects WHERE id=? AND revision=? " +
      "AND EXISTS(SELECT 1 FROM work_spaces WHERE id=? AND revision=?) AND " + live)
    .bind(id, p.revision, c.id, c.revision, user.id, Date.now())
    .first();
  requireThat(stillLive, "Refresh to check the latest job and access.", 409);

  if (user.role !== "owner") guestJob(env, p);
  const publicCopy = handover(p, c, proof);
  const blocked = locked(p) && !ready(p, proof);
  if (format === "handover") {
    allowed(owner || client);
    requireThat(publicCopy, "Handover is unavailable. Check review and current evidence.", 409);
    const checksum = await hash(JSON.stringify(publicCopy));
    requireThat(ready(p, proof), "Refresh before downloading the current handover.", 409);
    return { handover: publicCopy, checksum };
  }
  if (format === "archive") {
    allowed(owner);
    const archive = {
      format: "lazynext-private/1",
      company: c,
      job: p,
      checkedAt: Date.now(),
      currentProof: proof,
      notice: "Private copy for the owner. This historical record grants no current approval or access.",
    };
    return { archive, checksum: await hash(JSON.stringify(archive)) };
  }

  const base = {
    closed: accessMode(env) === "prepare",
    archived: env.WORKSPACE_MODE === "agency" && accessMode(env) === "prepare",
    id,
    company: c.name,
    audience: p.audience ?? (p.brief?.kind === "pilot" ? "agency" : "practice"),
    revision: p.revision,
    stage: p.stage,
    brief: p.brief,
    question: p.question,
    scope: p.plan?.scope,
    due: p.plan?.due,
    blocked,
    practice: p.brief?.kind === "signup",
    pilot: p.brief?.kind === "pilot",
    pilotAvailable: pilotCompany(env) === c.id,
  };
  // Build participant views by inclusion. A public handover is the only path
  // for the client to see any draft text, even after a correction or recall.
  if (client)
    return {
      ...base,
      handover: publicCopy,
      requestedChanges: v?.response && !v.response.accepted ? v.response.note : undefined,
    };
  if (reviewer && !locked(p))
    return { id, company: c.name, stage: p.stage, revision: p.revision, waiting: true };
  const internal = {
    ...base,
    version: v?.number ?? 0,
    proof,
    release: p.release,
    digest: locked(p) ? v?.digest : undefined,
    items: p.plan?.items.map((i) => ({
      label: i.label,
      role: i.role,
      specialty: i.specialty,
      result: i.result,
    })),
    work: locked(p) ? v?.draft : p.draft,
    findings: p.draft
      ? lintCopy([p.draft.text, p.draft.sources, p.draft.limits].join("\n")).slice(0, 15)
      : [],
    feedback:
      v?.reopened?.note ??
      (v?.response && !v.response.accepted ? v.response.note : undefined) ??
      (v?.review && !v.review.approved ? v.review.note : undefined),
    checkReady: ready(p, proof),
    roles: profiles.find((profile) => profile.name === c.template)?.roles,
  };
  if (reviewer) return { ...internal, reviewNote: v?.review?.note };
  const balance = p.plan
    ? { minutes: p.plan.maxMinutes - p.minutes, cents: p.plan.maxCents - p.cents }
    : undefined;
  if (maker) return { ...internal, balance };
  return {
    ...internal,
    space: p.space,
    balance,
    minutes: p.minutes,
    cents: p.cents,
    plan: p.plan,
    practiceBuild: base.practice ? env.PRACTICE_BUILD : undefined,
    planDigest: p.planDigest,
    suggested: p.stage === "planning" && p.brief ? suggested(p.brief) : undefined,
    versions: p.versions,
    history: p.history,
    ticket: p.ticket,
    seats: seats!.results,
    participants: p.participants,
    handover: publicCopy,
  };
}
