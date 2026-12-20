import { screenText } from "./policy";
import { blockingFindings, lintCopy } from "../copygate";
import { code, integer, object, requireThat } from "../delivery/model";
import type { Payload } from "../delivery/model";
import { TEMPLATE_PACKS } from "../templates";
import type { ReceiptSummary } from "./receipts";

export const seats = ["client", "maker", "reviewer"] as const;
export type Seat = (typeof seats)[number];
export type Role = Seat | "owner";
export type Stage =
  | "inbox"
  | "planning"
  | "clarify"
  | "work"
  | "review"
  | "approved"
  | "shared"
  | "accepted"
  | "cancelled";
export const kinds = ["document", "support", "change", "signup", "pilot"] as const;
export type Kind = (typeof kinds)[number];

export const profiles = TEMPLATE_PACKS.map((pack) => ({
  name: String(pack.name),
  version: Number(pack.version),
  description: String(pack.description),
  goals: pack.goals as string[],
  roles: (pack.roles as { id: string; title: string; mission: string }[]).map(({ id, title, mission }) => ({
    id,
    title,
    mission,
  })),
}));
export type Actor = { id: string; role: Role; project: string | null };
export type Brief = { title: string; kind: Kind; request: string; success: string };
export type Item = {
  label: string;
  role: "owner" | "maker";
  specialty: string;
  result?: string;
  author?: string;
  minutes?: number;
  cents?: number;
};
export type Plan = { scope: string; due: string; maxMinutes: number; maxCents: number; items: Item[] };
export type Work = { text: string; sources: string; limits: string };
type Decision = { by: string; at: number; note: string };
export type Revision = {
  number: number;
  plan: Plan;
  draft: Work;
  digest: string;
  by: string;
  at: number;
  proof?: ReceiptSummary;
  review?: Decision & { approved: boolean };
  shared?: number;
  response?: Decision & { accepted: boolean };
  reopened?: Decision;
};
export type Timeline = { id: string; at: number; actor: string; role: Role; action: string; detail: string };
export type Project = {
  id: string;
  space: string;
  revision: number;
  stage: Stage;
  brief?: Brief;
  question?: string;
  plan?: Plan;
  draft?: Work;
  ticket?: string;
  release?: string;
  planDigest?: string;
  audience?: "practice" | "agency";
  participants?: Partial<Record<Seat, string>>;
  versions: Revision[];
  history: Timeline[];
  minutes: number;
  cents: number;
};
export type Space = { id: string; name: string; template: string; goal: string; revision: number };

export function exact(data: Payload, ...keys: string[]) {
  requireThat(
    Object.keys(data).length === keys.length && keys.every((k) => Object.hasOwn(data, k)),
    "Provide only the fields shown for this step.",
  );
}
export function text(v: unknown, label: string, min = 1, max = 500) {
  requireThat(typeof v === "string", "Enter " + label + ".");
  const s = v.replace(/\r\n?/g, "\n").trim();
  requireThat(
    s.length >= min &&
      s.length <= max &&
      !/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(s),
    "Use " + min + " to " + max + " characters for " + label + ".",
  );
  screenText(s);
  return s;
}
function line(v: unknown, label: string, min: number, max: number) {
  const value = text(v, label, min, max);
  requireThat(!value.includes("\n"), "Use one line for " + label + ".");
  return value;
}
export function choice<T extends string>(v: unknown, options: readonly T[]): T {
  requireThat(typeof v === "string" && options.includes(v as T), "Choose one of the available options.");
  return v as T;
}
export function allowed(value: boolean) {
  requireThat(value, "This action needs different access.", 403);
}
export function fresh(value: boolean) {
  requireThat(value, "This job has changed. Refresh before trying again.", 409);
}
export const ref = () => "LN-" + crypto.randomUUID().replaceAll("-", "");
export function reference(value: unknown) {
  requireThat(typeof value === "string" && /^LN-[a-f0-9]{32}$/.test(value), "Invalid reference.");
  return value;
}
export const hex = (b: Uint8Array) => Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");
export const hash = async (value: string) =>
  hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));

export function company(data: Payload) {
  exact(data, "name", "template", "goal");
  return {
    name: line(data.name, "company name", 2, 70),
    template: choice(
      data.template,
      profiles.map((p) => p.name),
    ),
    goal: text(data.goal, "company goal", 8, 400),
  };
}
export function brief(data: Payload): Brief {
  exact(data, "title", "kind", "request", "success");
  return {
    title: line(data.title, "job title", 3, 110),
    kind: choice(data.kind, kinds),
    request: text(data.request, "the request", 12, 1500),
    success: text(data.success, "a clear success check", 8, 700),
  };
}

const playbook: Record<Kind, [string, string][]> = {
  document: [
    ["customer_success", "Identify the reader and the decision they need to make."],
    ["marketing", "Prepare the document. Cite a source for each factual claim."],
    ["qa", "Check the wording and test each success condition."],
  ],
  support: [
    ["customer_success", "Restate the problem and list the missing facts."],
    ["backend", "Reproduce the issue safely or record why it cannot be reproduced."],
    ["customer_success", "Draft the reply. Confirm the next action and the remaining uncertainty."],
  ],
  change: [
    ["cto", "Reproduce the original problem and record what you observed."],
    ["backend", "Prepare the smallest proposed change with a rollback route."],
    ["qa", "Check the changed version and repeat the original failure case."],
  ],
  signup: [
    ["cto", "Agree the form, release and separate test list. Confirm the permission window."],
    ["qa", "Check both submissions and three extra widths in Release checks."],
    ["customer_success", "Compare both receipts. Record any limits in the handover."],
  ],
  pilot: [
    ["cto", "Confirm the private preview, exact release, signed scope and isolated destination."],
    ["qa", "Verify the authorized version with the separate browser and receipt observer."],
    ["customer_success", "Record the visual review, any exceptions and the cleanup owner."],
  ],
};
export function suggested(b: Brief): Plan {
  return {
    scope: b.request.slice(0, 600),
    due: "",
    maxMinutes: 120,
    maxCents: 0,
    items: playbook[b.kind].map(([specialty, label]) => ({ label, role: "owner", specialty })),
  };
}
function plan(data: Payload, space: Space, now: number): Plan {
  exact(data, "scope", "due", "maxMinutes", "maxCents", "items");
  const roles = profiles.find((p) => p.name === space.template)!.roles.map((r) => r.id);
  const due = line(data.due, "due date", 10, 10);
  const date = new Date(due + "T00:00:00Z");
  requireThat(
    /^\d{4}-\d{2}-\d{2}$/.test(due) &&
      Number.isFinite(+date) &&
      date.toISOString().startsWith(due) &&
      due >= new Date(now).toISOString().slice(0, 10),
    "Choose today or a later date (UTC).",
  );
  requireThat(
    Array.isArray(data.items) && data.items.length >= 1 && data.items.length <= 10,
    "Use 1 to 10 tasks.",
  );
  const items = data.items.map((row) => {
    const item = object(row);
    exact(item, "label", "role", "specialty");
    return {
      label: line(item.label, "task description", 4, 230),
      role: choice(item.role, ["owner", "maker"] as const),
      specialty: choice(item.specialty, roles),
    };
  });
  requireThat(
    new Set(items.map((i) => i.label.toLowerCase())).size === items.length,
    "Give each task a distinct purpose.",
  );
  return {
    scope: text(data.scope, "scope", 8, 800),
    due,
    maxMinutes: integer(data.maxMinutes, 1, 100000, "Minutes"),
    maxCents: integer(data.maxCents, 0, 100000000, "Cost in cents"),
    items,
  };
}
function draft(data: Payload): Work {
  exact(data, "text", "sources", "limits");
  return {
    text: text(data.text, "work", 1, 4800),
    sources: text(data.sources, "evidence", 0, 800),
    limits: text(data.limits, "limits", 0, 600),
  };
}
export function mark(p: Project, user: Actor, action: string, detail: string, now: number) {
  requireThat(
    p.history.length < 500 || action === "cancel",
    "This job has reached its history limit. Start a follow-up job.",
    409,
  );
  p.revision++;
  p.history.push({ id: ref(), at: now, actor: user.id, role: user.role, action, detail });
}
export function newProject(space: string, user: Actor, request: Brief | undefined, now: number): Project {
  allowed(user.role === "owner");
  const p: Project = {
    audience: "practice",
    id: ref(),
    space,
    revision: 0,
    stage: request ? "planning" : "inbox",
    brief: request,
    versions: [],
    history: [],
    minutes: 0,
    cents: 0,
  };
  mark(p, user, request ? "request" : "open", "", now);
  return p;
}
export const latest = (p: Project) => p.versions.at(-1);
export const needsCheck = (p: Project) => p.brief?.kind === "signup" || p.brief?.kind === "pilot";
export const locked = (p: Project) => ["review", "approved", "shared", "accepted"].includes(p.stage);
export function ready(p: Project, proof?: ReceiptSummary | null) {
  if (p.audience === "agency" && p.brief?.kind !== "pilot") return false;
  if (!needsCheck(p)) return true;
  return (
    !!proof &&
    proof.ticket === p.ticket &&
    proof.project === p.id &&
    proof.release === p.release &&
    proof.passed &&
    proof.expires > Date.now() &&
    (p.brief?.kind !== "pilot" ||
      (proof.setCheck?.state === "aligned" && [2, 4, 6].includes(proof.setCheck.attempts) &&
        proof.checks.length === proof.setCheck.attempts &&
        proof.checks.every((c, i) => c.form === 1 + Math.floor(i / 2) &&
          c.width === (i % 2 ? 1280 : 390) && c.result === "pass"))) &&
    proof.mode === (p.brief?.kind === "pilot" ? "pilot" : "fixture") &&
    (!locked(p) || latest(p)?.proof?.digest === proof.digest)
  );
}

function saveTask(p: Project, user: Actor, data: Payload) {
  exact(data, "index", "result", "minutes", "cents");
  const work = p.plan!;
  const n = integer(data.index, 0, work.items.length - 1, "Task");
  const item = work.items[n];
  allowed(item.role === user.role);
  fresh(!item.result);
  const minutes = integer(data.minutes, 1, 100000, "Minutes");
  const cents = integer(data.cents, 0, 100000000, "Cost in cents");
  requireThat(
    p.minutes + minutes <= work.maxMinutes && p.cents + cents <= work.maxCents,
    "This exceeds the plan. Ask the owner to update the limits first.",
    409,
  );
  item.result = text(data.result, "task evidence", 8, 600);
  item.author = user.id;
  item.minutes = minutes;
  item.cents = cents;
  p.minutes += minutes;
  p.cents += cents;
  return item.label;
}
function returnToWork(p: Project) {
  p.stage = "work";
  p.draft = latest(p)?.draft;
}

export async function transition(
  current: Project,
  user: Actor,
  action: string,
  data: Payload,
  now: number,
  space: Space,
  proof?: ReceiptSummary | null,
) {
  const p = structuredClone(current);
  const { role } = user;
  allowed((role === "owner" || user.project === p.id) && p.space === space.id);
  const check = (stages: Stage[], ...roles: Role[]) => {
    allowed(roles.includes(role));
    fresh(stages.includes(p.stage));
  };
  const decision = () => {
    exact(data, "note");
    return { at: now, by: user.id, note: text(data.note, "a reason", 6, 500) };
  };
  const version = latest(p);
  let detail = "";
  switch (action) {
    case "request":
      check(["inbox", "clarify"], "client", "owner");
      p.brief = brief(data);
      p.question = undefined;
      p.stage = "planning";
      break;
    case "clarify":
      check(["planning"], "owner");
      detail = p.question = decision().note;
      p.stage = "clarify";
      break;
    case "plan":
      check(["planning"], "owner");
      p.plan = plan(data, space, now);
      if (needsCheck(p)) p.ticket = ref();
      p.stage = "work";
      break;
    case "limits": {
      check(["work"], "owner");
      exact(data, "maxMinutes", "maxCents", "reason");
      const w = p.plan!;
      const newTime = integer(data.maxMinutes, p.minutes, 100000, "Minutes");
      const newCost = integer(data.maxCents, p.cents, 100000000, "Cost in cents");
      detail =
        w.maxMinutes +
        " min / " +
        w.maxCents +
        " cents → " +
        newTime +
        " min / " +
        newCost +
        " cents. " +
        text(data.reason, "the reason for the change", 6, 220);
      w.maxMinutes = newTime;
      w.maxCents = newCost;
      break;
    }
    case "assign": {
      check(["work"], "owner");
      exact(data, "index", "role");
      const item = p.plan!.items[integer(data.index, 0, p.plan!.items.length - 1, "Task")];
      fresh(!item.result);
      item.role = choice(data.role, ["owner", "maker"] as const);
      detail = item.label + " → " + item.role;
      break;
    }
    case "task":
      check(["work"], "owner", "maker");
      detail = saveTask(p, user, data);
      break;
    case "redo": {
      check(["work"], "owner");
      exact(data, "index", "reason");
      const index = integer(data.index, 0, p.plan!.items.length - 1, "Task");
      const { label, specialty, role: assigned, result } = p.plan!.items[index];
      fresh(!!result);
      detail = label + ". " + text(data.reason, "a reason", 6, 200);
      p.plan!.items[index] = { label, specialty, role: assigned };
      break;
    }
    case "release":
      check(["work"], "owner");
      requireThat(needsCheck(p), "This job does not have a signup check.");
      if (p.brief?.kind === "pilot") {
        exact(data, "release", "planDigest");
        requireThat(
          typeof data.planDigest === "string" && /^[a-f0-9]{64}$/.test(data.planDigest),
          "Use the approved plan reference from the private pilot.",
        );
        if (p.planDigest) fresh(p.planDigest !== data.planDigest);
        p.planDigest = data.planDigest;
      } else exact(data, "release");
      if (p.release) {
        fresh(data.release !== p.release);
        // A pilot retest must retain the issue, past observations and lifetime run cap.
        if (p.brief?.kind === "signup") p.ticket = ref();
      }
      p.release = detail = code(data.release, "Preview version");
      break;
    case "new-check":
      check(["work"], "owner");
      requireThat(p.brief?.kind === "signup" && p.release && p.ticket, "Set a practice version first.");
      detail = p.ticket + ". " + decision().note;
      p.ticket = ref();
      break;
    case "draft":
      check(["work"], "owner", "maker");
      if (role === "maker") allowed(p.plan!.items.some((i) => i.role === "maker"));
      p.draft = draft(data);
      break;
    case "submit": {
      check(["work"], "owner", "maker");
      exact(data);
      if (role === "maker") allowed(p.plan!.items.some((i) => i.role === "maker"));
      requireThat(
        p.plan!.items.every((i) => i.result),
        "Record a result for every task first.",
        409,
      );
      const d = p.draft;
      requireThat(
        d && d.text.length >= 24 && d.sources.length >= 8 && d.limits.length >= 6,
        "Complete the work, evidence and limits before review.",
        409,
      );
      requireThat(
        !blockingFindings(lintCopy([d.text, d.sources, d.limits].join("\n"))).length,
        "Remove unsupported claims about compliance before review.",
        409,
      );
      requireThat(
        !version ||
          JSON.stringify(version.draft) !== JSON.stringify(d) ||
          (proof && proof.digest !== version.proof?.digest),
        "Address the feedback before submitting another version.",
        409,
      );
      requireThat(p.versions.length < 20, "Start a follow-up job for additional versions.", 409);
      requireThat(ready(p, proof), "Complete the matching release check and its separate review first.", 409);
      const number = p.versions.length + 1;
      const evidence = needsCheck(p) ? proof! : undefined;
      const digest = await hash(JSON.stringify([p.id, number, p.brief, p.plan, d, evidence]));
      p.versions.push({
        number,
        plan: structuredClone(p.plan!),
        draft: d,
        digest,
        by: user.id,
        at: now,
        proof: evidence,
      });
      detail = digest;
      p.stage = "review";
      break;
    }
    case "approve":
    case "return": {
      check(["review"], "reviewer");
      const reply = decision();
      allowed(version!.by !== user.id && !p.plan!.items.some((i) => i.author === user.id));
      if (action === "approve")
        requireThat(ready(p, proof), "The check changed or cannot be confirmed. Return for changes.", 409);
      version!.review = { ...reply, approved: action === "approve" };
      detail = reply.note;
      if (action === "return") returnToWork(p);
      else p.stage = "approved";
      break;
    }
    case "share":
      check(["approved"], "owner");
      exact(data);
      requireThat(
        version?.review?.approved && ready(p, proof),
        "Refresh and check the reviewed version first.",
        409,
      );
      version.shared = now;
      p.stage = "shared";
      break;
    case "accept":
    case "changes": {
      check(["shared"], "client");
      const reply = decision();
      if (action === "accept")
        requireThat(ready(p, proof), "The check has changed. Ask for a correction.", 409);
      version!.response = { ...reply, accepted: action === "accept" };
      detail = reply.note;
      if (action === "accept") p.stage = "accepted";
      else returnToWork(p);
      break;
    }
    case "reopen":
      check(["review", "approved", "shared", "accepted"], "owner");
      version!.reopened = decision();
      detail = version!.reopened.note;
      returnToWork(p);
      break;
    case "cancel":
      check(["inbox", "planning", "clarify", "work", "review", "approved", "shared", "accepted"], "owner");
      p.stage = "cancelled";
      detail = decision().note;
      break;
    default:
      requireThat(false, "Unknown action.");
  }
  mark(p, user, action, detail, now);
  return p;
}
