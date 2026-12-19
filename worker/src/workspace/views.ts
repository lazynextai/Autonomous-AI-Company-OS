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
  const account = { role: user.role, expires: user.expires, project: user.project };
  if (user.role !== "owner") return { account };
  const [spaces, jobs] = await db.batch([
    db.prepare("SELECT id,name,template,goal,revision FROM work_spaces ORDER BY created,id"),
    db.prepare(
      "SELECT id,space,title,stage,kind,updated,due,minutes,cents,revision FROM work_projects ORDER BY updated DESC,id",
    ),
  ]);
  return {
    account,
    profiles,
    spaces: spaces.results,
    jobs: jobs.results,
    ai: await meter(env),
    pilotCompany: pilotCompany(env),
  };
}

function handover(p: Project, c: Space, proof: ReceiptSummary | null) {
  const v = latest(p);
  if (!v?.shared || !v.review?.approved || !["shared", "accepted"].includes(p.stage) || !ready(p, proof))
    return null;
  return {
    format: "lazynext-handover/1",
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
          reference: proof.digest,
          expires: proof.expires,
        }
      : null,
    notice:
      proof?.mode === "pilot"
        ? "Only the approved preview and synthetic destination were checked. Live email and production remain untested."
        : proof
          ? "Practice form only. No customer website or live email delivery was tested."
          : "This is a record of a team review. External actions and claims have not been independently verified by Lazynext.",
  };
}

export async function view(env: WorkspaceEnv, user: Actor, id: string, format: "job" | "handover" | "archive") {
  const db = env.WORK_DB,
    p = await project(db, user, id);
  const c = await spaceById(db, p.space);
  const proof = await proofFor(env, p);
  const owner = user.role === "owner";
  const client = user.role === "client";
  const maker = user.role === "maker";
  const reviewer = user.role === "reviewer";
  const v = latest(p);
  const publicCopy = handover(p, c, proof);
  const blocked = locked(p) && !ready(p, proof);
  // A revoked invitation must also stop a read delayed by the evidence check.
  const stillLive = await db
    .prepare("SELECT 1 FROM work_projects WHERE id=? AND revision=? AND " + live)
    .bind(id, p.revision, user.id, Date.now())
    .first();
  requireThat(stillLive, "Refresh to check the latest job and access.", 409);

  if (format === "handover") {
    allowed(owner || client);
    requireThat(publicCopy, "Handover is unavailable. Check review and current evidence.", 409);
    return { handover: publicCopy, checksum: await hash(JSON.stringify(publicCopy)) };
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
    id,
    company: c.name,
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
  if (reviewer && !locked(p)) return { id, company: c.name, stage: p.stage, revision: p.revision, waiting: true };
  const internal = {
    ...base,
    version: v?.number ?? 0,
    proof,
    release: p.release,
    digest: locked(p) ? v?.digest : undefined,
    items: p.plan?.items.map((i) => ({ label: i.label, role: i.role, specialty: i.specialty, result: i.result })),
    work: locked(p) ? v?.draft : p.draft,
    findings: p.draft ? lintCopy([p.draft.text, p.draft.sources, p.draft.limits].join("\n")).slice(0, 15) : [],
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
  const seats = await db
    .prepare("SELECT role,phase,issued,expires FROM work_access WHERE project=? AND expires>?")
    .bind(id, Date.now())
    .all();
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
    seats: seats.results,
    handover: publicCopy,
  };
}
