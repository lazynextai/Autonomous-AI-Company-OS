import { requireThat } from "../delivery/model";
import { allowed, exact, hash, hex, ref } from "./model";
import type { Actor, Seat } from "./model";
import type { AgencyWindow } from "./policy";
import type { PilotBinding, ReceiptSummary } from "./receipts";

export interface WorkspaceEnv {
  WORK_DB: D1Database;
  WORKSPACE_MODE?: string;
  PILOT_HOST?: string;
  PILOT_START?: string;
  PILOT_END?: string;
  ASSETS: Fetcher;
  RECEIPTS?: { summary(project: string, ticket: string): Promise<ReceiptSummary | null> };
  AI?: Ai;
  WORKSPACE_AI?: string;
  PRACTICE_BUILD?: string;
  PILOT_COMPANY?: string;
  PILOT_CONTROL_SPACE?: string;
  PILOT_PROOF?: {
    available(window: AgencyWindow): Promise<boolean>;
    summary(project: string, ticket: string, link: PilotBinding): Promise<ReceiptSummary | null>;
  };
}

export { pilotCompany, sharedOrigin as origin } from "./policy";
export const dashboard = "https://dashboard.lazynext.com";
export const cookieName = "__Host-ln_work";
const hour = 3600000;
const sessionTime = 8 * hour;
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const valid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
export const cookie = (token: string, lifetime = sessionTime) =>
  cookieName +
  "=" +
  token +
  "; Path=/; HttpOnly; SameSite=Strict; Secure; Max-Age=" +
  (token ? Math.floor(lifetime / 1000) : 0);

// Accessible only on a named service binding from the owner dashboard.
export async function issueOwnerPass(db: D1Database) {
  const token = random(),
    now = Date.now();
  const rows = await db.batch([
    db.prepare("DELETE FROM work_access WHERE expires<=?").bind(now),
    db
      .prepare(
        "INSERT INTO work_access (id,project,role,phase,token_hash,issued,expires) " +
          "SELECT ?,NULL,'owner','code',?,?,? WHERE (SELECT COUNT(*) FROM work_access WHERE role='owner' AND phase='code')<10",
      )
      .bind(ref(), await hash(token), now, now + 60000),
  ]);
  requireThat(rows[1].meta.changes === 1, "Wait a minute before opening the workspace again.", 429);
  return token;
}

export async function invite(
  db: D1Database,
  project: string,
  role: Seat,
  checksum: string,
  now: number,
  end: number,
) {
  const pass = random();
  const statement = db
    .prepare(
      "INSERT INTO work_access(id,project,role,phase,token_hash,issued,expires) " +
        "SELECT ?,id,?,'code',?,?,? FROM work_projects WHERE id=? AND checksum=? " +
        "ON CONFLICT(project,role) DO UPDATE SET id=excluded.id,phase='code',token_hash=excluded.token_hash," +
        "issued=excluded.issued,expires=excluded.expires",
    )
    .bind(
      ref(),
      role,
      await hash(pass),
      now,
      Math.min(now + (end === Number.MAX_SAFE_INTEGER ? 24 * hour : 15 * 60000), end),
      project,
      checksum,
    );
  return { pass, statement };
}

export async function enter(
  db: D1Database,
  raw: Record<string, unknown>,
  owner: boolean,
  until = Number.MAX_SAFE_INTEGER,
) {
  exact(raw, "code");
  const error = "This code cannot be used. Ask for a new one.";
  requireThat(valid(raw.code), error, 401);
  const token = random(),
    now = Date.now();
  const issued = await db
    .prepare(
      "UPDATE work_access SET phase='session',token_hash=?,issued=?,expires=? " +
        "WHERE token_hash=? AND phase='code' AND expires>? AND (role='owner')=? RETURNING id",
    )
    .bind(
      await hash(token),
      now,
      Math.min(now + sessionTime, until),
      await hash(raw.code),
      now,
      owner ? 1 : 0,
    )
    .first();
  requireThat(issued, error, 401);
  return cookie(token, Math.min(sessionTime, until - now));
}

export function session(req: Request) {
  const prefix = cookieName + "=";
  const values = (req.headers.get("cookie") || "")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.startsWith(prefix));
  const value = values.length === 1 ? values[0].slice(prefix.length) : "";
  return valid(value) ? value : "";
}

export async function actor(req: Request, db: D1Database) {
  const value = session(req);
  const row = value
    ? await db
        .prepare(
          "SELECT id,role,project,expires FROM work_access " +
            "WHERE token_hash=? AND phase='session' AND expires>?",
        )
        .bind(await hash(value), Date.now())
        .first<Actor & { expires: number }>()
    : null;
  requireThat(row, "Sign in to open your workspace.", 401);
  return row;
}

export const live = "EXISTS(SELECT 1 FROM work_access WHERE id=? AND phase='session' AND expires>?)";
export function check(user: Actor, project: string) {
  allowed(user.role === "owner" || user.project === project);
}
export async function revoke(db: D1Database, req: Request, all: boolean) {
  if (all) {
    const user = await actor(req, db);
    allowed(user.role === "owner");
    await db
      .prepare("DELETE FROM work_access WHERE role='owner' AND " + live)
      .bind(user.id, Date.now())
      .run();
  } else {
    const value = session(req);
    if (value)
      await db
        .prepare("DELETE FROM work_access WHERE token_hash=? AND phase='session'")
        .bind(await hash(value))
        .run();
  }
  return cookie("");
}
