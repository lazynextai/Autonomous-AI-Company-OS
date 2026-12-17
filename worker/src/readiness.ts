/**
 * Capability / readiness matrix — configured vs live-probed vs stale vs merely
 * documented. Extends the existing `/api/v1/connectors` credential map and the
 * health-check KV breadcrumbs; it does not duplicate them. Honest by design:
 * `probe-ok` only ever means a zero-side-effect read probe actually succeeded.
 */
import { Env, json } from "./gateway";
import { CONNECTOR_IDS, connCred, brevoCred } from "./services";
import { probeFor, isAuthenticated, setupReason, executeRead, readErrors, type ReadPlan, type ReadScope } from "./connector_checks";

export const STALE_MS = 7 * 86_400_000;

export function probeSupport(connector: string, cred: string | null) {
  const plan = cred ? probeFor(connector, cred) : null;
  return { supported: isAuthenticated(plan), reason: isAuthenticated(plan) ? null : setupReason(connector, cred) };
}

export type CapabilityState =
  | "probe-ok" | "probe-failed" | "stale" | "configured-unprobed" | "documented-only" | "absent";

export interface CapabilityFacts {
  configured: boolean;
  documented: boolean;
  probe_supported: boolean;
  last_probe_ok: number | null;
  last_probe_at: string | null;
}

export function classifyCapability(facts: CapabilityFacts, nowMs = Date.now(), staleMs = STALE_MS): CapabilityState {
  if (!facts.configured && !facts.documented) return "absent";
  if (!facts.configured) return "documented-only";
  if (!facts.probe_supported || facts.last_probe_at == null) return "configured-unprobed";
  const age = nowMs - Date.parse(facts.last_probe_at);
  if (!Number.isFinite(age) || age < 0 || age > staleMs) return "stale";
  if (facts.last_probe_ok === 1) return "probe-ok";
  if (facts.last_probe_ok === 0) return "probe-failed";
  return "configured-unprobed";
}

export interface MatrixRow {
  capability: string;
  documented: boolean;
  configured: boolean;
  probe_supported: boolean;
  last_probe_at: string | null;
  last_probe_ok: number | null;
  last_error: string | null;
  keystore: string | null;
  state: CapabilityState;
  scope: ReadScope | null;
  observed_at: string | null;
  observed_ok: boolean | null;
  next_step: string | null;
  linked_via: string[];
  linked_accounts?: string[];
}

export function matrixSummary(rows: MatrixRow[]): Record<string, number> {
  const out: Record<string, number> = {
    total: rows.length, "probe-ok": 0, "probe-failed": 0, stale: 0,
    "configured-unprobed": 0, "documented-only": 0, absent: 0,
  };
  for (const r of rows ?? []) out[r.state] = (out[r.state] ?? 0) + 1;
  return out;
}

const BREADCRUMBS: { key: string; label: string; stale_ms: number }[] = [
  { key: "cron:last_tick", label: "cron tick", stale_ms: 25 * 60_000 },
  { key: "maint:last_run", label: "daily maintenance", stale_ms: 26 * 3_600_000 },
  { key: "mon:last_sweep", label: "monitor sweep", stale_ms: 26 * 3_600_000 },
  { key: "seq:last_run", label: "lead sequence", stale_ms: 26 * 3_600_000 },
  { key: "billing:last_reconcile", label: "billing reconcile", stale_ms: 26 * 3_600_000 },
  { key: "ledger:last_build", label: "ledger build", stale_ms: 26 * 3_600_000 },
  { key: "cap:last_probe", label: "capability probe", stale_ms: 12 * 3_600_000 },
];

function breadcrumbTime(raw: string | null): number | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const at = Number(parsed.at ?? parsed);
    if (Number.isFinite(at)) return at;
  } catch {
    /* bare number / timestamp string */
  }
  const asNumber = Number(raw);
  if (Number.isFinite(asNumber)) return asNumber;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function readinessBreadcrumbs(env: Env, nowMs = Date.now()): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (const b of BREADCRUMBS) {
    const raw = await env.EPHEMERAL.get(b.key).catch(() => null);
    const parsed = breadcrumbTime(raw);
    const at = parsed != null && parsed >= 0 && parsed <= nowMs ? parsed : null;
    out.push({
      key: b.key,
      label: b.label,
      at: at == null ? null : new Date(at).toISOString(),
      age_ms: at == null ? null : Math.max(nowMs - at, 0),
      stale: at == null ? true : nowMs - at > b.stale_ms,
      present: raw != null,
    });
  }
  return out;
}

const readinessSchemaReady = new WeakSet<D1Database>();

export async function ensureReadinessSchema(env: Env): Promise<void> {
  if (readinessSchemaReady.has(env.DB)) return;
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS capability_readiness (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       capability TEXT NOT NULL UNIQUE,
       last_probe_at TEXT,
       last_probe_ok INTEGER,
       last_error TEXT,
       documented INTEGER NOT NULL DEFAULT 0 CHECK (documented IN (0, 1)),
       probe_supported INTEGER NOT NULL DEFAULT 1 CHECK (probe_supported IN (0, 1)),
       keystore TEXT,
       created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
       updated_at TEXT
     )`,
  ).run();
  readinessSchemaReady.add(env.DB);
}

// A provider response may concern an older key or a different destination.
// Bind the proof to the current secret, exact result and reader revision.
// The signature lives only in KV. Do not expose it through the matrix.
const revision = 3;
const evidenceKey = (id: string) => `cap:read:${revision}:${id}`;
type Evidence = { at: string; ok: boolean; error: string | null; scope: ReadScope; linked: string[] };
type Signed = Evidence & { signature: string };

async function signature(env: Env, id: string, cred: string, result: Evidence) {
  if (!env.API_TOKEN) return "";
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", bytes.encode(env.API_TOKEN), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const message = JSON.stringify(["connector-read", revision, id, cred, result.scope, result.at, result.ok, result.error, result.linked]);
  const mac = await crypto.subtle.sign("HMAC", key, bytes.encode(message));
  return btoa(String.fromCharCode(...new Uint8Array(mac)));
}

async function evidence(env: Env, id: string, cred: string, plan: ReadPlan): Promise<Evidence | null> {
  const raw = await env.EPHEMERAL.get(evidenceKey(id));
  if (!raw) return null;
  try {
    const proof = JSON.parse(raw) as Signed;
    if (!proof?.signature || proof.scope !== plan.scope || typeof proof.ok !== "boolean" ||
        typeof proof.at !== "string" || !Array.isArray(proof.linked) || !proof.linked.every(name => CONNECTOR_IDS.includes(name)) ||
        proof.signature !== await signature(env, id, cred, proof)) return null;
    return proof;
  } catch { return null; }
}

async function credential(env: Env, id: string) {
  const cred = id === "brevo" ? (await brevoCred(env))?.key ?? null : await connCred(env, id);
  return { cred, plan: cred ? probeFor(id, cred) : null };
}

async function recordRead(env: Env, id: string, interactive = false) {
  const { cred, plan } = await credential(env, id);
  const authenticated = isAuthenticated(plan);
  let proof: Evidence | null = null;
  let cached = false;
  if (cred && plan) {
    const previous = await evidence(env, id, cred, plan);
    const age = previous ? Date.now() - Date.parse(previous.at) : Infinity;
    if (age >= 0 && age < (interactive ? 5 : 30) * 60_000) {
      proof = previous;
      cached = true;
    } else {
      const result = await executeRead(id, plan);
      proof = { at: new Date().toISOString(), ok: result.ok, error: result.error, scope: plan.scope, linked: result.linked ?? [] };
      const stamp = await signature(env, id, cred, proof);
      if (stamp) await env.EPHEMERAL.put(evidenceKey(id), JSON.stringify({ ...proof, signature: stamp }), { expirationTtl: 30 * 86400 });
    }
  }
  const keystore = cred ? ((await env.EPHEMERAL.get(`conn:${id}`)) ? "kv" : "secret") : "none";
  const verdict = proof && authenticated ? proof : null;
  // Overwrite nulls too. Neither disconnected providers nor non-authenticated
  // reads inherit any previous success or failure.
  await env.DB.prepare(
    `INSERT INTO capability_readiness
       (capability, last_probe_at, last_probe_ok, last_error, documented, probe_supported, keystore, updated_at)
     VALUES (?, ?, ?, ?, 1, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(capability) DO UPDATE SET
       last_probe_at = excluded.last_probe_at, last_probe_ok = excluded.last_probe_ok,
       last_error = excluded.last_error, probe_supported = excluded.probe_supported,
       keystore = excluded.keystore, updated_at = excluded.updated_at`,
  ).bind(id, verdict?.at ?? null, verdict ? Number(verdict.ok) : null, verdict?.error ?? null, Number(authenticated), keystore).run();
  return {
    capability: id, configured: !!cred, authenticated, cached, scope: plan?.scope ?? null,
    observed_at: proof?.at ?? null, ok: proof?.ok ?? null, error: proof?.error ?? null,
    next_step: followUp(id, cred, plan, proof),
  };
}

function followUp(id: string, cred: string | null, plan: ReadPlan | null, proof: Evidence | null): string | null {
  if (!plan || !isAuthenticated(plan)) return setupReason(id, cred);
  if (!proof) return "Waiting for a check of the current configuration.";
  if (proof.ok) return null;
  if (id === "ghost" && proof.error === "Owner setup incomplete")
    return "Restore the owned Ghost site privately before reconnecting its integration. Public setup is disabled.";
  if (proof.error === "HTTP 429") return "Provider rate limit. Retry after its reset.";
  if (proof.error === "HTTP 403" || proof.error === "Insufficient scope")
    return "Review the grant and resource permissions. A write grant may omit read access.";
  if (proof.error === "Authorization failed" || proof.error === "HTTP 401" || proof.error === "Grant unavailable" || proof.error === "Token expired")
    return "Renew the provider grant or replace the rejected credential.";
  if (id === "listmonk" && proof.error === "Target unavailable")
    return "The list API accepted the account. Confirm the intended list ID before changing the destination.";
  if (proof.error === "HTTP 404" || proof.error === "HTTP 400" || proof.error === "Target unavailable")
    return "Confirm the target still exists and the configured identifier matches.";
  return "Review the provider status and read permissions before retrying.";
}

export async function checkCapability(env: Env, input: unknown): Promise<Response> {
  const name = (input as { capability?: unknown } | null)?.capability;
  if (typeof name !== "string" || !CONNECTOR_IDS.includes(name) || Object.keys(input as object).length !== 1) {
    return json({ error: "Provide exactly one catalogue capability." }, 400);
  }
  await ensureReadinessSchema(env);
  return json(await recordRead(env, name, true));
}

// Keep concurrent outbound calls below the Worker connection limit and
// never stamp a completed sweep after a storage error.
async function each<T>(fn: (id: string) => Promise<T>, ids: readonly string[] = CONNECTOR_IDS): Promise<T[]> {
  const results: T[] = [];
  for (let start = 0; start < ids.length; start += 4) {
    results.push(...await Promise.all(ids.slice(start, start + 4).map(fn)));
  }
  return results;
}

/** Full sweeps run every six hours. Rotation invalidates a credential-bound
 * proof sooner, so also read just the renewed connectors on intervening ticks. */
export async function refreshCapabilityReadiness(env: Env, refreshed: readonly string[] = []) {
  const last = await env.EPHEMERAL.get("cap:last_probe");
  const lastAt = breadcrumbTime(last);
  const age = lastAt ? Date.now() - lastAt : Infinity;
  const recent = age >= 0 && age < 6 * 3_600_000;
  const ids = recent ? CONNECTOR_IDS.filter(id => refreshed.includes(id)) : CONNECTOR_IDS;
  if (!ids.length) return { skipped: "recent", probed: 0, ok: 0, failed: 0, unsupported: 0 };
  await ensureReadinessSchema(env);
  const rows = await each(id => recordRead(env, id), ids);
  const counted = rows.filter(r => r.authenticated);
  const summary = {
    probed: counted.length, ok: counted.filter(r => r.ok).length, failed: counted.filter(r => !r.ok).length,
    unsupported: rows.filter(r => r.configured && !r.authenticated).length,
  };
  // A partial refresh must never postpone a full sweep.
  if (!recent) await env.EPHEMERAL.put("cap:last_probe", JSON.stringify({ at: Date.now(), revision, ...summary }));
  return summary;
}

export async function capabilityMatrix(env: Env): Promise<Response> {
  await ensureReadinessSchema(env);
  const { results } = await env.DB.prepare(
    "SELECT capability, last_probe_at, last_probe_ok, keystore FROM capability_readiness",
  ).all<{ capability: string; last_probe_at: string | null; last_probe_ok: number | null; keystore: string | null }>();
  const stored = new Map((results ?? []).map(r => [r.capability, r]));
  const rows = await each<MatrixRow>(async id => {
    const { cred, plan } = await credential(env, id);
    const support = isAuthenticated(plan);
    const row = stored.get(id);
    let proof = cred && plan ? await evidence(env, id, cred, plan) : null;
    if (support && proof && (row?.last_probe_at !== proof.at || row.last_probe_ok !== Number(proof.ok))) proof = null;
    const facts: CapabilityFacts = {
      configured: Boolean(cred), documented: true, probe_supported: support,
      last_probe_ok: support && proof ? Number(proof.ok) : null, last_probe_at: support && proof ? proof.at : null,
    };
    const state = classifyCapability(facts);
    const err = proof?.error;
    return {
      capability: id, ...facts, state, scope: plan?.scope ?? null,
      last_error: err ? (/^HTTP \d{3}$/.test(err) || readErrors.some(x => x === err) ? err : "Read probe unavailable") : null,
      keystore: cred ? (proof ? row?.keystore ?? "unknown" : "unknown") : "none",
      observed_at: proof?.at ?? null, observed_ok: proof?.ok ?? null,
      next_step: state === "stale" ? "Check the current configuration again." : followUp(id, cred, plan, proof),
      linked_via: [], linked_accounts: state === "probe-ok" ? proof?.linked ?? [] : [],
    };
  });
  for (const row of rows) row.linked_via = rows.filter(r => r.linked_accounts?.includes(row.capability)).map(r => r.capability);
  return json({
    generated_at: new Date().toISOString(), summary: matrixSummary(rows), connectors: rows,
    services: await readinessBreadcrumbs(env),
  });
}
