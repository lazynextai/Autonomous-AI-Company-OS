/**
 * Extend the existing company clock. The Mac reports proof of completion for
 * three recent slots. No backup, recovery key, email text or recipients are
 * accepted from the Mac. Only the scheduled handler can request a warning.
 */
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import type { Env } from "./gateway";

const origin = "https://ai-company.lazynext.com/internal/backup-receipt";
const repo = "lazynextai/Autonomous-AI-Company-OS";
const actions = "https://api.github.com/repos/" + repo + "/actions";
const prefix = "private-health/hourly/v1/";
const flag = "flag:hourly_alerts";
const last = "history:alerts:last";
const hour = 3600;
const slot = (t: number) => Math.floor((t - 1800) / hour) * hour + 1800;

type Config = { mode: "observe" | "test" | "live"; publicKey: string; first: number; testUntil: number };
type Mac = { checked: number; marks: string[] };
type Cloud = "ok" | "failed" | "waiting" | "missing" | "unknown";
type Reason = "backup" | "absent" | "unconfirmed" | "offline" | "late";
type Mail = (subject: string, body: string) => Promise<{ ok: boolean; status: number }>;
type Context = Pick<Env, "EPHEMERAL" | "MEDIA">;

async function config(env: Context): Promise<Config | null> {
  const raw = await env.EPHEMERAL.get(flag);
  if (!raw || !env.MEDIA) return null;
  const c = JSON.parse(raw);
  if (!c || !["observe", "test", "live"].includes(c.mode) ||
      typeof c.publicKey !== "string" || !/^[0-9a-f]{64}$/.test(c.publicKey) ||
      !Number.isSafeInteger(c.first) || c.first !== slot(c.first) || !Number.isSafeInteger(c.testUntil)) return null;
  return c;
}

function response(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

const markPattern = /^(?:[a-f0-9]{32}|bad|wait)$/;
const validMac = (r: Mac) => Number.isSafeInteger(r?.checked) && Array.isArray(r.marks) &&
  r.marks.length === 3 && r.marks.every(m => typeof m === "string" && markPattern.test(m));

export async function receiveBackupCheck(req: Request, env: Context, now = Date.now()): Promise<Response> {
  try {
    if (req.url !== origin || req.method !== "POST" || (req.headers.get("content-length") ?? "0") !== "0" ||
        req.headers.has("transfer-encoding") || !env.MEDIA) return response(404);
    const auth = /^Check (\d{10})\.([a-z0-9,-]{3,98})\.([a-f0-9]{128})$/.exec(req.headers.get("authorization") ?? "");
    if (!auth || Math.abs(Number(auth[1]) * 1000 - now) > 120000) return response(404);
    const receipt: Mac = { checked: Number(auth[1]), marks: auth[2].split(",") };
    if (!validMac(receipt)) return response(404);
    const c = await config(env);
    if (!c) return response(404);
    const key = await crypto.subtle.importKey("raw", Buffer.from(c.publicKey, "hex"), "Ed25519", false, ["verify"]);
    const text = ["backup-status-v1", "POST", origin, auth[1], auth[2]].join("\n");
    if (!await crypto.subtle.verify("Ed25519", key, Buffer.from(auth[3], "hex"),
      new TextEncoder().encode(text))) return response(404);

    const path = prefix + "receipt";
    const old = await env.MEDIA.get(path);
    if (old && (await old.json<Mac>()).checked >= receipt.checked) return response(409);
    const accepted = await env.MEDIA.put(path, JSON.stringify(receipt), {
      onlyIf: old ? { etagMatches: old.etag } : { etagDoesNotMatch: "*" },
    });
    if (!accepted) return response(409);
    await env.EPHEMERAL.put("history:alerts:mac", String(receipt.checked), { expirationTtl: 172800 }).catch(() => {});
    return response(204);
  } catch {
    return response(503);
  }
}

// The hourly workflow accepts success only on a complete, encrypted Drive
// readback. Its weekly database job and disabled legacy timer cannot stand in.
async function cloudStatus(due: number, token: string | null, send: typeof fetch, clock: string | null):
    Promise<{ state: Cloud; mark?: string }> {
  const get = async (suffix: string) => {
    const headers: Record<string, string> = {
      "User-Agent": "Lazynext-Backup-Check/1", Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2026-03-10",
    };
    if (token) headers.Authorization = "Bearer " + token;
    const r = await send(actions + suffix, {
      headers, redirect: "manual", signal: AbortSignal.timeout(9000),
    });
    if (r.status !== 200) throw new Error("status unavailable");
    return r.json<any>();
  };
  try {
    const list = await get("/workflows/backup.yml/runs?branch=main&event=workflow_dispatch&exclude_pull_requests=true&per_page=12");
    if (!Array.isArray(list.workflow_runs)) return { state: "unknown" };
    // Prefer the dispatch ID even if a manual copy has the same title. At
    // rollover the clock may already be pointing at the next hour.
    const dispatch = clock ? JSON.parse(clock) : null;
    const expected = dispatch?.slot === new Date(due * 1000).toISOString().slice(0, 13) &&
      dispatch.state === "accepted" && Number.isSafeInteger(dispatch.run) ? dispatch.run : null;
    const matches = list.workflow_runs.filter((r: any) => {
      const at = Date.parse(r.created_at) / 1000;
      return at >= due && at < due + hour && r.path === ".github/workflows/backup.yml" &&
        r.display_title === "Hourly history backup" && r.event === "workflow_dispatch" &&
        r.head_branch === "main" && r.repository?.full_name === repo && r.head_repository?.full_name === repo;
    });
    const job = expected ? matches.find((r: any) => r.id === expected) : matches[0];
    if (!job) return { state: "missing" };
    if (!expected && matches.some((r: any) => r.status === "completed" && r.conclusion !== "success"))
      return { state: "failed" };
    if (job.status !== "completed") return { state: "waiting" };
    if (job.conclusion !== "success") return { state: "failed" };
    if (!Number.isSafeInteger(job.id) || job.id < 1 || !Number.isSafeInteger(job.run_attempt) || job.run_attempt < 1)
      return { state: "unknown" };
    const attempt = job.id + "/attempts/" + job.run_attempt;
    const detail = await get("/runs/" + attempt + "/jobs");
    if (!Array.isArray(detail.jobs)) return { state: "unknown" };
    const successful = detail.jobs.length === 1 && detail.jobs[0].conclusion === "success" &&
      detail.jobs[0].steps?.some((s: any) => s.name === "Verify the private history destination" && s.conclusion === "success");
    if (!successful) return { state: "failed" };
    const mark = createHash("sha256").update("run-" + job.id + "-" + job.run_attempt).digest("hex").slice(0, 32);
    return { state: "ok", mark };
  } catch {
    return { state: "unknown" };
  }
}

export function decideAlert(cloud: Cloud, mac: "ok" | "bad" | "wait", age: number): Reason | null {
  if (cloud === "failed") return "backup";
  if (cloud === "missing" && age >= 1200 && mac !== "ok") return "absent";
  if (mac === "bad") return "offline";
  if (age < 1800 || mac === "ok") return null;
  return cloud === "ok" ? "late" : "unconfirmed";
}

const messages: Record<Reason, [string, string]> = {
  backup: ["Hourly backup failed", "The backup job failed or did not confirm a complete copy in Google Drive. Keep your earlier backups safe."],
  absent: ["Hourly backup missing", "The expected hourly backup has not appeared. Keep your earlier backups safe."],
  unconfirmed: ["Backup status unknown", "The cloud check could not confirm this hour’s backup. Keep your earlier copies safe."],
  offline: ["Offline check failed", "The Mac reported a problem checking this backup. Keep earlier copies safe and open Backup alerts on your Mac."],
  late: ["Offline check overdue", "The cloud backup succeeded. Your Mac has not confirmed its offline check. If it is asleep or off, wake it, sign in and connect it to the internet. It will catch up automatically."],
};

export function warningText(reason: Reason | "test", due: number): [string, string] {
  if (reason === "test") return ["Lazynext backup alerts test", "Test only. This is the single test of your Gmail backup alerts. No failure is being reported. No action is needed."];
  const when = new Date((due + 19800) * 1000).toISOString().slice(0, 16).replace("T", " ") + " IST";
  const [title, body] = messages[reason];
  return ["Lazynext - " + title + " - " + when, body + " This warning is for " + when + "."];
}

type Delivery = { due: number; state: "claimed" | "accepted" | "rejected" | "uncertain"; retry?: boolean };

// A conditional write precedes every send, including the single test. A lost
// response is not an invitation to repeat an email. Bound history to 48 slots.
async function once(store: R2Bucket, mail: Mail, reason: Reason | "test", due: number) {
  const test = reason === "test";
  const key = prefix + (test ? "test" : "hour-" + (Math.floor(due / hour) % 48));
  const previous = await store.get(key);
  if (previous) {
    const old = await previous.json<Delivery>();
    if (test || old.due > due || (old.due === due && !old.retry)) return old.state;
  }
  const claim = await store.put(key, JSON.stringify({ due, state: "claimed" }), {
    onlyIf: previous ? { etagMatches: previous.etag } : { etagDoesNotMatch: "*" },
  });
  if (!claim) return "claimed";
  const info: Delivery = { due, state: "uncertain" };
  try {
    const sent = await mail(...warningText(reason, due));
    if (sent.ok) info.state = "accepted";
    else if (sent.status >= 400 && sent.status < 500) {
      info.state = "rejected";
      info.retry = !test && sent.status === 429;
    }
  } catch { /* An ambiguous delivery cannot safely be repeated. */ }
  await store.put(key, JSON.stringify(info), { onlyIf: { etagMatches: claim.etag } });
  return info.state;
}

export async function checkBackupAlerts(event: { cron: string; scheduledTime: number }, env: Context,
    github: () => Promise<string | null>, mail: Mail, send: typeof fetch = fetch, now = Date.now()) {
  if (event.cron !== "*/10 * * * *" || !Number.isSafeInteger(event.scheduledTime) ||
      now - event.scheduledTime >= 600000 || event.scheduledTime > now + 60000 || !env.MEDIA) return;
  const c = await config(env);
  if (!c) return;
  const at = Math.floor(event.scheduledTime / 60000) * 60;
  // At the top of the hour check the hour that just ended. Never race a
  // dispatch with a missing-file warning while the new upload is starting.
  const due = slot(at - 1);
  if (due < c.first) return;
  const clock = await env.EPHEMERAL.get("history:clock:last").catch(() => null);
  const cloud = await cloudStatus(due, await github().catch(() => null), send, clock);
  const receipt = await env.MEDIA.get(prefix + "receipt");
  const rec = receipt ? await receipt.json<Mac>() : null;
  let mac: "ok" | "bad" | "wait" = "wait";
  if (rec && validMac(rec) && rec.checked <= Math.floor(now / 1000) + 120) {
    const mark = rec.marks[(slot(rec.checked) - due) / hour];
    if (mark === "bad") mac = "bad";
    else if (mark && mark !== "wait" && (cloud.mark ? mark === cloud.mark : cloud.state === "unknown")) mac = "ok";
  }
  const warning = decideAlert(cloud.state, mac, at - due);
  let delivery = "quiet";
  if (c.mode === "test" && at <= c.testUntil && c.testUntil - at <= hour) {
    delivery = await once(env.MEDIA, mail, "test", due);
  } else if (c.mode === "live" && warning) {
    delivery = await once(env.MEDIA, mail, warning, due);
  }
  await env.EPHEMERAL.put(last, JSON.stringify({ at, due, mode: c.mode,
    cloud: cloud.state, mac, warning, delivery }), { expirationTtl: 172800 });
}
