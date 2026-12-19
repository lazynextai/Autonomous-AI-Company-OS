import type { WorkspaceEnv } from "./access";
import { requireThat } from "../delivery/model";
import type { Project } from "./model";

const agencyHost = /^agency-[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?\.lazynext\.com$/;
const spaceCode = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/;
const companyCode = /^LN-[a-f0-9]{32}$/;
export type AgencyWindow = { company: string; space: string; host: string; start: string; end: string };
export function validWindow(w: AgencyWindow, now = Date.now()) {
  const from = Date.parse(w.start),
    until = Date.parse(w.end);
  return (
    companyCode.test(w.company) &&
    spaceCode.test(w.space) &&
    agencyHost.test(w.host) &&
    Number.isFinite(from) &&
    Number.isFinite(until) &&
    from <= now &&
    now < until &&
    until - from <= 30 * 86400000 &&
    new Date(from).toISOString() === w.start &&
    new Date(until).toISOString() === w.end
  );
}
export const sharedOrigin = "https://workspace.lazynext.com";
export const setupMessage = "Customer access is closed. The owner can still prepare for a pilot.";

// Changing a checkbox, submitting a brief or choosing a template never enables access.
// A live customer installation must have a dedicated host, database and service.
// Owners can still read their records and stop access after the agreement ends.
export function workspaceOrigin(env: WorkspaceEnv) {
  if (env.WORKSPACE_MODE !== "agency") return sharedOrigin;
  return agencyHost.test(env.PILOT_HOST ?? "") ? "https://" + env.PILOT_HOST : null;
}
function agencyWindow(env: WorkspaceEnv): AgencyWindow {
  return {
    company: env.PILOT_COMPANY ?? "",
    space: env.PILOT_CONTROL_SPACE ?? "",
    host: env.PILOT_HOST ?? "",
    start: env.PILOT_START ?? "",
    end: env.PILOT_END ?? "",
  };
}
export function pilotCompany(env: WorkspaceEnv, now = Date.now()) {
  const w = agencyWindow(env);
  return env.WORKSPACE_MODE === "agency" &&
    env.PILOT_PROOF &&
    !env.RECEIPTS &&
    !env.AI &&
    env.WORKSPACE_AI !== "enabled" &&
    !env.PRACTICE_BUILD &&
    validWindow(w, now)
    ? w.company
    : null;
}
// A second private service must confirm the same installation and dates.
// Loss of that confirmation closes guest access and keeps owner cleanup available.
export async function checkedAccess(env: WorkspaceEnv): Promise<WorkspaceEnv> {
  if (!pilotCompany(env)) return env;
  try {
    if ((await env.PILOT_PROOF!.available(agencyWindow(env))) === true) return env;
  } catch {
    /* An unavailable service grants no access. */
  }
  return { ...env, PILOT_PROOF: undefined };
}
export function accessMode(env: WorkspaceEnv) {
  if (pilotCompany(env)) return "agency";
  if (
    env.WORKSPACE_MODE === "practice" &&
    !env.PILOT_COMPANY &&
    !env.PILOT_PROOF &&
    !env.PILOT_CONTROL_SPACE &&
    !env.PILOT_HOST &&
    !env.PILOT_START &&
    !env.PILOT_END
  )
    return "practice";
  return "prepare";
}
export function guestLimit(env: WorkspaceEnv) {
  const mode = accessMode(env);
  requireThat(mode !== "prepare", setupMessage, 403);
  return mode === "agency" ? Date.parse(env.PILOT_END!) : Number.MAX_SAFE_INTEGER;
}
export function guestJob(env: WorkspaceEnv, p: Project) {
  guestLimit(env);
  if (env.WORKSPACE_MODE === "agency") {
    requireThat(
      p.audience === "agency" && p.space === pilotCompany(env) && (!p.brief || p.brief.kind === "pilot"),
      setupMessage,
      403,
    );
  } else {
    requireThat(p.audience !== "agency" && p.brief?.kind !== "pilot", setupMessage, 403);
  }
}

// A convenience check for common accidental pastes, never a promise to detect
// every secret or all personal data. Do not include rejected text in errors.
export function screenText(value: string) {
  const sensitive =
    /[^\s<>@]@[^\s<>@]/u.test(value) ||
    /\b(?:https?:\/\/|www\.)/i.test(value) ||
    /\b(?:password|access[ _-]?token|api[ _-]?key|client[ _-]?secret|private[ _-]?key)\s*[:=]\s*\S+/i.test(
      value,
    ) ||
    /\b(?:bearer\s+[A-Za-z0-9._~+/=-]{12,}|[a-f0-9]{64}|gh[pousr]_[a-zA-Z0-9]{20,}|sk-[a-zA-Z0-9_-]{20,})\b/i.test(
      value,
    ) ||
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(value);
  requireThat(
    !sensitive,
    "Remove email addresses, access details and web links. Use a short reference instead.",
  );
}
