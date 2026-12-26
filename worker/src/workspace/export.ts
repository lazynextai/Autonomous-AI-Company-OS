import { requireThat } from "../delivery/model";
import { live } from "./access";
import type { WorkspaceEnv } from "./access";
import { allowed, hash, reference } from "./model";
import type { Actor, Project, Space } from "./model";

// One bounded, consistent read. Never export the login tables, bearer tickets,
// contact settings, AI history, other companies or an agency installation.
export async function companyCopy(env: WorkspaceEnv, user: Actor, id: string) {
  allowed(user.role === "owner" && env.WORKSPACE_MODE === "prepare");
  const at = Date.now();
  const db = env.WORK_DB;
  const args = [reference(id), user.id, at] as const;
  const [company, jobs] = await db.batch([
    db.prepare("SELECT id,name,template,goal,revision FROM work_spaces WHERE id=? AND " + live).bind(...args),
    db
      .prepare(
        "SELECT id,revision,record,checksum FROM work_projects WHERE space=? AND " +
          live +
          " ORDER BY updated DESC,id LIMIT 51",
      )
      .bind(...args),
  ]);
  const space = company.results[0] as Space | undefined;
  requireThat(company.success && jobs.success && space?.id === id, "Company unavailable.", 404);
  const list = jobs.results as { id: string; revision: number; record: string; checksum: string }[];
  requireThat(
    list.length <= 50 && list.reduce((n, j) => n + j.record.length, 0) <= 3000000,
    "This company is too large for a single file. Download jobs separately.",
    409,
  );
  const records = await Promise.all(
    list.map(async (row) => {
      const p = JSON.parse(row.record) as Project;
      requireThat(
        row.checksum === (await hash(row.record)) &&
          row.revision === p.revision &&
          p.revision === p.history.length &&
          p.space === id &&
          p.id === row.id &&
          p.audience !== "agency" &&
          p.brief?.kind !== "pilot",
        "A job could not be verified. No file was created.",
        409,
      );
      return {
        id: p.id,
        stage: p.stage,
        revision: p.revision,
        brief: p.brief,
        question: p.question,
        plan: p.plan,
        draft: p.draft,
        versions: p.versions,
        history: p.history,
        minutes: p.minutes,
        cents: p.cents,
      };
    }),
  );
  const archive = {
    format: "lazynext-company/1",
    at,
    space,
    records,
    notice:
      "Private working copy. Review decisions are historical. This file cannot grant access or approve work.",
  };
  // Role names are useful for review. Session IDs, the hashes tied to
  // those actors, and evidence lookup values are not portable.
  const omit = new Set(["actor", "author", "by", "proof", "digest", "ticket", "participants", "planDigest"]);
  const safe = JSON.stringify(archive, (key, value) => (omit.has(key) ? undefined : value));
  return { archive: JSON.parse(safe) as typeof archive, checksum: await hash(safe) };
}

// Same verified snapshot as the private export. Only return the fields the
// board needs. A completion event remains historical when work is redone.
export async function dayReview(env: WorkspaceEnv, user: Actor, id: string) {
  const { archive } = await companyCopy(env, user, id);
  const tasks: { id: string; title: string; at: number; task: string; revision: number }[] = [];
  let cost = 0,
    minutes = 0,
    completed = 0,
    done = 0,
    pending = 0;
  const open = [];
  for (const job of archive.records) {
    const title = job.brief?.title || "Waiting for details";
    cost += job.cents;
    minutes += job.minutes;
    for (const [index, event] of job.history.entries()) {
      if (event.action !== "task") continue;
      requireThat(
        typeof event.detail === "string" && Number.isSafeInteger(event.at),
        "Check activity before relying on this summary.",
        409,
      );
      tasks.push({ id: job.id, title, at: event.at, task: event.detail, revision: index + 1 });
      completed++;
    }
    if (job.stage === "accepted" || job.stage === "cancelled") continue;
    const remaining = job.plan?.items.filter((item) => !item.result) || [];
    done += job.plan?.items.filter((item) => item.result).length || 0;
    pending += remaining.length;
    open.push({
      id: job.id,
      title,
      stage: job.stage,
      due: job.plan?.due || "",
      next: job.stage === "work" ? remaining[0]?.label : "",
      todo: remaining.length,
      available: job.plan ? job.plan.maxCents - job.cents : null,
      time: job.plan ? job.plan.maxMinutes - job.minutes : null,
    });
  }
  tasks.sort((a, b) => b.at - a.at || b.revision - a.revision || a.id.localeCompare(b.id));
  open.sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999") || a.id.localeCompare(b.id));
  return {
    space: id,
    at: archive.at,
    minutes,
    cents: cost,
    open,
    done,
    pending,
    completed,
    recent: tasks.slice(0, 50),
  };
}
