import { integer, object, requireThat } from "../delivery/model";
import type { Payload } from "../delivery/model";
import { accessMode, guestJob, guestLimit, setupMessage } from "./policy";
import { check, invite, live, pilotCompany } from "./access";
import type { WorkspaceEnv } from "./access";
import {
  allowed,
  brief,
  choice,
  company,
  exact,
  fresh,
  hash,
  mark,
  needsCheck,
  newProject,
  ref,
  reference,
  seats,
  transition,
} from "./model";
import type { Actor, Project, Space, Seat } from "./model";
import type { ReceiptSummary } from "./receipts";

function changed(result: D1Result) {
  fresh(result.success && result.meta.changes === 1);
}

export async function spaceById(db: D1Database, id: string) {
  const row = await db
    .prepare("SELECT id,name,template,goal,revision FROM work_spaces WHERE id=?")
    .bind(reference(id))
    .first<Space>();
  requireThat(row, "Company not found.", 404);
  return row;
}

export async function saveSpace(db: D1Database, user: Actor, data: Payload, id?: string) {
  allowed(user.role === "owner");
  const now = Date.now();
  if (!id) {
    const c = company(data),
      space = ref();
    const row = await db
      .prepare(
        "INSERT INTO work_spaces(id,name,template,goal,revision,created) " +
          "SELECT ?,?,?,?,1,? WHERE (SELECT COUNT(*) FROM work_spaces)<30 AND " +
          live,
      )
      .bind(space, c.name, c.template, c.goal, now, user.id, now)
      .run();
    requireThat(
      row.meta.changes === 1,
      "Check your access or remove an empty company. You can have 30 at a time.",
      409,
    );
    return { id: space };
  }
  const c = await spaceById(db, id);
  fresh(c.revision === data.revision);
  if (data.action === "erase") {
    exact(data, "action", "revision", "confirm");
    requireThat(data.confirm === c.name, "Type the company name to remove it.");
    const row = await db
      .prepare(
        "DELETE FROM work_spaces WHERE id=? AND revision=? AND " +
          "NOT EXISTS(SELECT 1 FROM work_projects WHERE space=?) AND " +
          live,
      )
      .bind(id, c.revision, id, user.id, now)
      .run();
    requireThat(
      row.meta.changes === 1,
      "Only an empty company can be removed. Refresh and check its jobs.",
      409,
    );
    return { erased: true };
  }
  exact(data, "action", "revision", "name", "goal");
  requireThat(data.action === "edit", "Unknown company action.");
  const next = company({ name: data.name, goal: data.goal, template: c.template });
  changed(
    await db
      .prepare(
        "UPDATE work_spaces SET name=?,goal=?,revision=revision+1 WHERE id=? AND revision=? AND " + live,
      )
      .bind(next.name, next.goal, id, c.revision, user.id, now)
      .run(),
  );
  return { id };
}

function index(p: Project, now: number) {
  return [
    p.revision,
    p.brief?.title ?? "Waiting for a request",
    p.stage,
    p.brief?.kind ?? "",
    p.plan?.due ?? "",
    p.minutes,
    p.cents,
    now,
  ];
}
export async function create(env: WorkspaceEnv, user: Actor, data: Payload) {
  const db = env.WORK_DB;
  allowed(user.role === "owner");
  exact(data, "space", "request");
  if (accessMode(env) === "prepare") requireThat(data.request !== null, setupMessage, 403);
  const c = await spaceById(db, reference(data.space));
  const now = Date.now();
  const p = newProject(c.id, user, data.request === null ? undefined : brief(object(data.request)), now);
  if (env.WORKSPACE_MODE === "agency") {
    allowed(pilotCompany(env) === p.space && (!p.brief || p.brief.kind === "pilot"));
    p.audience = "agency";
  } else allowed(p.brief?.kind !== "pilot");
  const record = JSON.stringify(p);
  const row = await db
    .prepare(
      "INSERT INTO work_projects(id,space,revision,title,stage,kind,due,minutes,cents,updated,record,checksum) " +
        "SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM work_projects)<500 AND " +
        live,
    )
    .bind(p.id, c.id, ...index(p, now), record, await hash(record), user.id, now)
    .run();
  requireThat(
    row.meta.changes === 1,
    "Could not create this job. Check your access and the 500 job limit.",
    409,
  );
  return { id: p.id, revision: p.revision };
}

export async function project(env: WorkspaceEnv, user: Actor, id: string) {
  const db = env.WORK_DB;
  check(user, reference(id));
  const row = await db
    .prepare("SELECT revision,space,record,checksum FROM work_projects WHERE id=? AND " + live)
    .bind(id, user.id, Date.now())
    .first<{ revision: number; space: string; record: string; checksum: string }>();
  requireThat(row, "Job unavailable.", 404);
  const p = JSON.parse(row.record) as Project;
  requireThat(
    p.id === id &&
      p.space === row.space &&
      p.revision === row.revision &&
      p.history.length === row.revision &&
      (await hash(row.record)) === row.checksum,
    "The stored record could not be confirmed. No changes were made.",
    503,
  );
  if (env.WORKSPACE_MODE === "agency") allowed(p.audience === "agency" && p.space === env.PILOT_COMPANY);
  else allowed(p.audience !== "agency" && p.brief?.kind !== "pilot");
  if (user.role !== "owner") guestJob(env, p);
  await Promise.all(
    p.versions.map(async (v, index) => {
      requireThat(
        v.number === index + 1 &&
          v.digest === (await hash(JSON.stringify([p.id, v.number, p.brief, v.plan, v.draft, v.proof]))),
        "A submitted version has changed. The owner needs to check the record.",
        503,
      );
    }),
  );
  return p;
}

export async function proofFor(env: WorkspaceEnv, p: Project): Promise<ReceiptSummary | null> {
  if (!needsCheck(p) || !p.ticket || !p.release) return null;
  try {
    if (p.brief?.kind === "pilot") {
      if (pilotCompany(env) !== p.space || !p.planDigest) return null;
      const proof = await env.PILOT_PROOF!.summary(p.id, p.ticket, {
        company: p.space,
        scope: env.PILOT_CONTROL_SPACE!,
        planDigest: p.planDigest,
      });
      return proof?.project === p.id &&
        proof.ticket === p.ticket &&
        proof.mode === "pilot" &&
        proof.expires > Date.now()
        ? proof
        : null;
    }
    if (!env.RECEIPTS) return null;
    const proof = await env.RECEIPTS.summary(p.id, p.ticket);
    return proof?.project === p.id &&
      proof.ticket === p.ticket &&
      proof.mode === "fixture" &&
      proof.expires > Date.now()
      ? proof
      : null;
  } catch {
    return null;
  }
}

export async function update(env: WorkspaceEnv, user: Actor, id: string, input: Payload) {
  exact(input, "action", "revision", "data");
  const db = env.WORK_DB;
  const action = input.action;
  requireThat(typeof action === "string", "Choose a job action.");
  const data = object(input.data);
  const seen = integer(input.revision, 1, 501, "Revision");
  const current = await project(env, user, id);
  if (accessMode(env) === "prepare")
    requireThat(!["submit", "share", "clarify"].includes(action), setupMessage, 403);
  // A customer can be typing while the owner invites a reviewer. Only ignore
  // intervening access events, never edits. The write still requires the
  // current revision AND the same live seat in a single statement.
  if (current.audience === "agency" || env.WORKSPACE_MODE === "agency") {
    if (!["cancel", "revoke", "erase"].includes(action)) {
      allowed(current.audience === "agency" && pilotCompany(env) === current.space);
      if (action === "request") allowed(data.kind === "pilot");
    }
  }
  const revision = current.revision;
  fresh(
    seen === revision ||
      (user.role !== "owner" &&
        seen < revision &&
        current.history.slice(seen).every((e) => e.action === "invite" || e.action === "revoke")),
  );
  if (action === "erase") {
    allowed(user.role === "owner");
    exact(data, "confirm");
    requireThat(
      current.stage === "cancelled" && data.confirm === id,
      "Stop the job and confirm its reference first.",
      409,
    );
    changed(
      await db
        .prepare("DELETE FROM work_projects WHERE id=? AND revision=? AND " + live)
        .bind(id, revision, user.id, Date.now())
        .run(),
    );
    return { erased: true };
  }
  const managing = action === "invite" || action === "revoke";
  let p: Project;
  let seat: Seat | undefined;
  if (managing) {
    allowed(user.role === "owner");
    fresh(current.stage !== "cancelled");
    seat = choice(data.role, seats);
    p = current;
    if (action === "invite") guestJob(env, p);
    if (action === "invite" && env.WORKSPACE_MODE === "agency") {
      exact(data, "role", "verified", "recipient");
      requireThat(
        data.verified === true &&
          typeof data.recipient === "string" &&
          /^[a-zA-Z][a-zA-Z0-9_-]{2,39}$/.test(data.recipient),
        "Confirm the intended person and use a short private role reference.",
      );
      const recipient = data.recipient.toLowerCase();
      const people = (p.participants ??= {});
      requireThat(
        Object.entries(people).every(([role, person]) =>
          role === seat ? person === recipient : person !== recipient,
        ),
        "Each role needs a different verified person. Keep the original reference when replacing a code.",
        409,
      );
      people[seat] = recipient;
    } else exact(data, "role");
    mark(p, user, action, seat, Date.now());
  } else {
    const space = await spaceById(db, current.space);
    if (action === "request" && data.kind === "pilot") allowed(pilotCompany(env) === current.space);
    if (action === "release" && current.brief?.kind === "signup" && env.PRACTICE_BUILD) {
      requireThat(data.release === env.PRACTICE_BUILD, "Use the current private practice version.", 409);
    }
    const proof = ["submit", "approve", "share", "accept"].includes(action)
      ? await proofFor(env, current)
      : null;
    p = await transition(current, user, action, data, Date.now(), space, proof);
  }
  if (p.audience === "agency" && !["cancel", "revoke", "erase"].includes(action)) {
    allowed(pilotCompany(env) === p.space);
  }
  const record = JSON.stringify(p);
  const checksum = await hash(record);
  const now = Date.now();
  const stmt = db
    .prepare(
      "UPDATE work_projects SET revision=?,title=?,stage=?,kind=?,due=?,minutes=?,cents=?," +
        "updated=?,record=?,checksum=? WHERE id=? AND revision=? AND " +
        live,
    )
    .bind(...index(p, now), record, checksum, id, revision, user.id, now);
  // The checksum includes a fresh event ID. A stale first statement cannot
  // authorize the second one, even for two simultaneous identical invitations.
  const batch = [stmt];
  let pass: string | undefined;
  if (seat && action === "invite") {
    const result = await invite(db, id, seat, checksum, now, guestLimit(env));
    pass = result.pass;
    batch.push(result.statement);
  } else if (action === "revoke" || action === "cancel") {
    batch.push(
      db
        .prepare(
          "DELETE FROM work_access WHERE project=? AND (role=? OR ?=1) " +
            "AND EXISTS(SELECT 1 FROM work_projects WHERE id=? AND checksum=?)",
        )
        .bind(id, seat ?? "", action === "cancel" ? 1 : 0, id, checksum),
    );
  }
  const rows = await db.batch(batch);
  changed(rows[0]);
  if (pass) changed(rows[1]);
  return { id, revision: p.revision, pass };
}
