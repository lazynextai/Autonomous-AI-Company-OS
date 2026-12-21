/**
 * Evidence for one opt-in preview workflow. Pure transitions, no network or
 * database access. A browser and a receipt observer cannot sign for each other.
 */
import type { RecipientCheck } from "./recipient";
export const WIDTHS = [390, 1280] as const;
export const DISPLAY_WIDTHS = [340, 768, 1440] as const;
export const RUNNER_VERSION = "1.2.0";
export const STABLE_MS = 2500;
export const PROTOCOL = "journey/1";
export type Actor = "operator" | "browser" | "receiver" | "reviewer";
export interface Scope {
  space: string;
  origin: string;
  destination: string;
  mode: "fixture" | "pilot";
  windowSeconds: number;
  reviewer: string;
}
export type Payload = Record<string, unknown>;
export class Invalid extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function requireThat(value: unknown, message: string, status = 400): asserts value {
  if (!value) throw new Invalid(message, status);
}

export function object(value: unknown): Payload {
  requireThat(value && typeof value === "object" && !Array.isArray(value), "Expected an object.");
  return value as Payload;
}

function only(row: Payload, ...keys: string[]) {
  requireThat(Object.keys(row).every(k => keys.includes(k)), "Unexpected data. Remove extra fields.");
}
export function code(value: unknown, key: string): string {
  requireThat(typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(value),
    key + " must be a short identifier. Do not enter personal data.");
  return value;
}
export function integer(value: unknown, min: number, max: number, key: string): number {
  requireThat(typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max,
    key + " must be a whole number from " + min + " to " + max + ".");
  return value;
}
function label(value: unknown, key: string): string {
  requireThat(typeof value === "string" && value === value.trim() && value.length <= 80 &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} '’.,?!()_&-]*$/u.test(value), "Use a short, exact " + key + ".");
  return value;
}
function choice<T extends string>(value: unknown, keys: readonly T[], key: string): T {
  requireThat(typeof value === "string" && keys.includes(value as T), "Invalid " + key + ".");
  return value as T;
}

export interface Spec extends Scope {
  kind: "newsletter" | "inquiry" | "booking" | "support";
  task: string;
  path: string;
  form: string;
  labels: string[];
  button: string;
  confirmation: string;
  reviewer: string;
  maxRuns: number;
  retainDays: number;
}
function specification(b: Payload, scope: Scope): Spec {
  only(b, "kind", "task", "path", "form", "labels", "button", "confirmation", "reviewer", "maxRuns", "retainDays");
  requireThat(typeof b.path === "string" && b.path.length <= 150 &&
    /^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*$/.test(b.path), "Enter a preview path without a host or query.");
  requireThat(Array.isArray(b.labels) && b.labels.length > 0 && b.labels.length <= 3, "Specify 1 to 3 field labels.");
  const labels = b.labels.map(s => label(s, "field label"));
  requireThat(new Set(labels).size === labels.length, "Remove repeated field labels.");
  return {
    ...scope, task: code(b.task, "Issue"), path: b.path, form: code(b.form, "Form"),
    kind: choice(b.kind, ["newsletter", "inquiry", "booking", "support"], "journey"),
    labels, button: label(b.button, "button name"), confirmation: label(b.confirmation, "confirmation"),
    reviewer: code(b.reviewer, "Reviewer code"), maxRuns: integer(b.maxRuns, 1, scope.mode === "pilot" ? 2 : 30, "Run limit"),
    retainDays: integer(b.retainDays, 1, 90, "Retention days"),
  };
}

const browserStates = ["confirmed", "missing_form", "wrong_form", "missing_field", "ambiguous",
  "low_contrast", "contrast_unknown", "confirmation_changed", "unsupported_form", "layout_review",
  "unreachable", "disabled", "hidden_control", "visibility_unknown", "no_confirmation", "version_mismatch", "outside_scope", "unavailable"] as const;
type Signal = typeof browserStates[number];
export interface PageCheck {
  signal: Signal;
  elapsedMs: number;
  stableMs?: number;
  displayWidths?: number[];
  reviewWidth?: number;
  release: string | null;
  labelIndex: number | null;
  // Computed only from approved controls, never raw HTML, screenshots or lead data.
  fingerprint: string | null;
}
type EarlierReading = { matches: number; other: number; digest: string };
export interface Receipt {
  available: boolean; matches: number; other: number; digest: string | null;
  conflict?: true; reused?: true; retryConflict?: true;
  mapping?: RecipientCheck;
  // Only for detecting a replacement across a gap. Never count an earlier
  // reading as a result of the current observation.
  previous?: EarlierReading;
}
export interface Probe {
  width: number;
  trace: string;
  armedAt?: number;
  browser?: PageCheck;
  receipt?: Receipt;
}
type Phase = "proposed" | "authorized" | "running" | "awaiting" | "verified" | "blocked" |
  "unknown" | "accepted" | "reopened" | "revoked" | "expired";

// References point at private, independently maintained agreements. They
// cannot confer authority or demonstrate that the owner's statements are true.
function readiness(value: unknown, reviewer: string) {
  const data = object(value);
  only(data, "planDigest", "owner", "incidentOwner", "safetyRef", "erasureRef", "clearance", "isolation", "cleanup");
  requireThat(typeof data.planDigest === "string" && /^[a-f0-9]{64}$/.test(data.planDigest),
    "Provide the digest of the reviewed plan.");
  requireThat(data.clearance === true && data.isolation === true && data.cleanup === true,
    "Confirm authority, isolation, stop and cleanup arrangements first.");
  const ref = (name: string) => {
    const result = code(data[name], name);
    requireThat(!/^(unset|none|unknown|placeholder|pending|replace|todo|false|true|na)$/i.test(result),
      "Supply the agreed reference.");
    return result;
  };
  const owner = ref("owner"), incidentOwner = ref("incidentOwner");
  const safetyRef = ref("safetyRef"), erasureRef = ref("erasureRef");
  requireThat(owner.toLowerCase() !== reviewer.toLowerCase(), "Use an independent reviewer.");
  return { planDigest: data.planDigest, owner, incidentOwner, safetyRef, erasureRef,
    clearance: true, isolation: true, cleanup: true };
}
export interface Run {
  id: string;
  release: string;
  permission: string;
  readiness?: ReturnType<typeof readiness>;
  authorizedAt: number;
  expiresAt: number;
  startedAt?: number;
  leaseUntil?: number;
  reportedAt?: number;
  tool?: { runner: string; browser: string };
  observeAfter?: number;
  observedAt?: number;
  receiptPolicy?: "pair/1" | "pair/2";
  resolvedBy?: string;
  probes: Probe[];
}
export interface Ticket {
  protocol: typeof PROTOCOL;
  spec: Spec;
  status: Phase;
  createdAt: number;
  retainUntil: number;
  attempts: number;
  run?: Run;
  review?: { reference: string; at: number; accepted: boolean; reason: string; visualReview?: true };
  lastAccepted?: { release: string; at: number; reference: string };
  firstFailure?: { release: string; reason: string };
  reopenCount: number;
  reason: string;
  repair?: { reference: string; release: string };
  costs: { humanMinutes: number; directCents: number; recordedRuns: number };
  costRun?: string;
}
export function effective(t: Ticket, now: number): Phase {
  if (now >= t.retainUntil) return "expired";
  if ((t.status === "verified" || (t.status === "accepted" && t.spec.mode === "pilot")) &&
      (!t.run || !currentEvidence(t.run, t.spec.mode))) return "unknown";
  if (t.status === "running" && now >= (t.run?.leaseUntil ?? 0)) return "unknown";
  if (!t.run || now < t.run.expiresAt) return t.status;
  if (t.status === "authorized" || t.status === "verified") return "expired";
  if (t.status === "running" || t.status === "awaiting") return "unknown";
  return t.status;
}

export function compatible(spec: Scope, scope: Scope) {
  return spec.mode === scope.mode && spec.space === scope.space && spec.origin === scope.origin &&
    spec.reviewer === scope.reviewer && spec.destination === scope.destination && spec.windowSeconds === scope.windowSeconds;
}

export function verdict(p: Probe, release: string, requireAddress = false): string {
  if (p.receipt?.retryConflict) return "retry_conflict";
  if (p.receipt?.reused) return "record_reused";
  if (p.receipt?.mapping === "different") return "recipient_mismatch";
  if (p.receipt?.conflict) return "receipt_changed";
  if (p.receipt?.available && p.receipt.other > 0) return "misrouted";
  if (p.receipt?.available && p.receipt.matches > 1) return "duplicate";
  const b = p.browser;
  if (!b) return "unobserved";
  if (b.signal === "outside_scope" || b.signal === "version_mismatch" || b.signal === "unavailable") return b.signal;
  if (b.release !== release) return "version_mismatch";
  if (b.signal !== "confirmed") return b.signal;
  if (!p.receipt?.available) return "receipt_unknown";
  if (p.receipt.matches !== 1) return "missing_receipt";
  return p.receipt.mapping === "unverified" || (requireAddress && p.receipt.mapping !== "matched")
    ? "receipt_unknown" : "pass";
}
const inconclusive = new Set(["receipt_unknown", "unobserved", "unavailable", "version_mismatch", "outside_scope",
  "visibility_unknown", "contrast_unknown", "unsupported_form", "layout_review"]);

function coversDisplays(widths: unknown): boolean {
  return Array.isArray(widths) && widths.length === DISPLAY_WIDTHS.length &&
    DISPLAY_WIDTHS.every((w, i) => widths[i] === w);
}

// Do not let a partly completed job from an older runner acquire new approval.
export function currentEvidence(run: Run, mode: Scope["mode"]) {
  return run.tool?.runner === RUNNER_VERSION && run.receiptPolicy === (mode === "pilot" ? "pair/2" : "pair/1") &&
    (mode !== "pilot" || run.probes.every(p => p.receipt?.mapping === "matched")) &&
    evaluate(run.probes, run.release).status === "verified" &&
    run.probes.every((p, i) => p.width === WIDTHS[i] && p.browser?.signal === "confirmed" &&
      coversDisplays(p.browser.displayWidths) && p.browser.stableMs === STABLE_MS &&
      p.browser.elapsedMs >= STABLE_MS && !!p.armedAt && !!run.reportedAt &&
      run.reportedAt - p.armedAt >= STABLE_MS);
}
export function evaluate(probes: Probe[], release: string): { status: "blocked" | "unknown" | "verified"; reason: string } {
  const values = probes.map(p => verdict(p, release));
  const failure = values.find(s => s !== "pass" && !inconclusive.has(s));
  if (failure) return { status: "blocked", reason: failure };
  const pending = values.find(s => s !== "pass");
  const traces = probes.map(p => p.trace);
  const receipts = probes.map(p => p.receipt?.digest);
  if (pending || probes.length !== WIDTHS.length || probes.some((p, i) => p.width !== WIDTHS[i]) ||
      !traces.every(t => typeof t === "string" && /^[a-f0-9]{32}$/.test(t)) ||
      !receipts.every(d => typeof d === "string" && /^[a-f0-9]{64}$/.test(d)) ||
      new Set(traces).size !== WIDTHS.length || new Set(receipts).size !== WIDTHS.length)
    return { status: "unknown", reason: pending ?? "unobserved" };
  return { status: "verified", reason: "exact_match" };
}
export function needsReconciliation(run?: Run): boolean {
  if (!run?.startedAt || run.resolvedBy) return false;
  return run.probes.some(p => !p.browser || !p.receipt?.available ||
    p.browser.signal === "outside_scope" || p.browser.signal === "unavailable" ||
    p.receipt.conflict || p.receipt.reused || p.receipt.retryConflict || p.receipt.matches > 1 || p.receipt.other > 0 ||
    (run.readiness && p.armedAt && p.receipt.mapping !== "matched") ||
    (p.armedAt && (p.receipt.matches !== 1 || p.browser.signal !== "confirmed")) ||
    (!p.armedAt && p.receipt.matches > 0));
}


function rowsFor(run: Run, data: Payload, update: (p: Probe, row: Payload) => void) {
  const rows = data.probes;
  requireThat(Array.isArray(rows) && rows.length === WIDTHS.length, "Two viewport observations required.");
  for (const [index, probe] of run.probes.entries()) {
    const row = object(rows[index]);
    requireThat(row.width === probe.width && row.trace === probe.trace, "Observation does not match this run.", 409);
    update(probe, row);
  }
}

function browserResult(t: Ticket, run: Run, data: Payload, now: number) {
  only(data, "run", "probes", "tool");
  requireThat(t.status === "running" && run.id === data.run, "No matching browser claim.", 409);
  const tool = object(data.tool);
  only(tool, "runner", "browser");
  requireThat(typeof tool.runner === "string" && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(tool.runner)
    && typeof tool.browser === "string" && /^Chromium-\d{1,4}(?:\.\d{1,8}){1,4}$/.test(tool.browser),
    "Browser and runner versions required.");
  run.tool = { runner: tool.runner, browser: tool.browser };
  rowsFor(run, data, (probe, row) => {
    only(row, "width", "trace", "signal", "elapsedMs", "release", "labelIndex", "fingerprint",
      "stableMs", "displayWidths", "reviewWidth");
    const signal = choice(row.signal, browserStates, "browser result");
    const release = row.release === null ? null : code(row.release, "Observed release");
    if (!inconclusive.has(signal)) requireThat(release === run.release, "Release mismatch.");
    const labelIndex = row.labelIndex === null ? null : integer(row.labelIndex, 0, t.spec.labels.length - 1, "Label");
    const fingerprint = row.fingerprint;
    requireThat(fingerprint === null || (typeof fingerprint === "string" && /^[a-f0-9]{64}$/.test(fingerprint)),
      "Invalid control fingerprint.");
    const elapsedMs = integer(row.elapsedMs, 0, 120000, "Elapsed ms");
    const proof: Partial<PageCheck> = {};
    if (signal === "confirmed") {
      requireThat(probe.armedAt && fingerprint && labelIndex != null, "Control evidence required.");
      requireThat(tool.runner === RUNNER_VERSION && row.stableMs === STABLE_MS &&
        elapsedMs >= STABLE_MS && now - probe.armedAt >= STABLE_MS && coversDisplays(row.displayWidths),
        "Current display and confirmation evidence required.");
      proof.stableMs = STABLE_MS;
      proof.displayWidths = [...DISPLAY_WIDTHS];
    } else {
      requireThat(row.stableMs === undefined && row.displayWidths === undefined, "Unexpected display evidence.");
    }
    if (signal === "layout_review") {
      const w = integer(row.reviewWidth, 1, 10000, "Display width");
      requireThat(DISPLAY_WIDTHS.some(value => value === w), "Unknown display width.");
      proof.reviewWidth = w;
    } else requireThat(row.reviewWidth === undefined, "Unexpected display width.");
    probe.browser = { signal, release, labelIndex, fingerprint, elapsedMs, ...proof };
  });
  run.reportedAt = now;
  run.observeAfter = now + t.spec.windowSeconds * 1000;
  t.status = "awaiting";
  t.reason = "receipt_pending";
}

// If a runner stopped after reserving a submission, the observer still
// needs the original traces. Wait until the entire browser lease and then the
// observation window have elapsed. This path creates no browser evidence.
export function receiptWindow(t: Ticket, now: number): number | undefined {
  const run = t.run;
  if (!run || run.resolvedBy || now >= run.expiresAt ||
      !["awaiting", "unknown", "verified", "accepted"].includes(effective(t, now))) return undefined;
  if (run.reportedAt != null) return run.observeAfter;
  if (run.leaseUntil == null || now < run.leaseUntil || !run.probes.some(p => p.armedAt != null)) return undefined;
  const after = run.leaseUntil + t.spec.windowSeconds * 1000;
  return after < run.expiresAt ? after : undefined;
}

function receiverResult(t: Ticket, run: Run, data: Payload, now: number) {
  only(data, "run", "probes", "policy");
  const after = receiptWindow(t, now);
  requireThat(run.id === data.run && after != null, "No matching receipt check.", 409);
  requireThat(now >= after, "Observation window still open.", 409);
  const pilot = t.spec.mode === "pilot";
  const policy = pilot ? "pair/2" : "pair/1";
  requireThat(data.policy === policy, "Update the observer and read both attempts together. Do not submit again.", 409);
  requireThat(!run.receiptPolicy || run.receiptPolicy === policy,
    "This earlier reading cannot be upgraded. Reconcile the original evidence before arranging a fresh check.", 409);
  run.observeAfter = after;
  const previouslyVerified = t.status === "verified" || t.status === "accepted";
  const before = JSON.stringify(run.probes);
  rowsFor(run, data, (probe, row) => {
    only(row, "width", "trace", "available", "matches", "other", "digest", "reused", "mapping", "retryConflict");
    requireThat(typeof row.available === "boolean", "Receipt availability required.");
    const matches = integer(row.matches, 0, 10000, "Matching events");
    const other = integer(row.other, 0, 10000, "Unexpected events");
    requireThat(row.available || (matches === 0 && other === 0), "Unavailable observations cannot assert counts.");
    requireThat(row.retryConflict === undefined || (row.retryConflict === true && !row.available),
      "A disputed retry cannot assert a successful reading.");
    requireThat(!probe.receipt?.retryConflict || row.retryConflict === true,
      "This test has a conflicting retry. A new test needs fresh approval.", 409);
    requireThat(row.reused === undefined || (row.reused === true && row.available && matches + other > 0),
      "A shared record needs evidence at both widths.");
    const mapping = pilot && row.available
      ? choice(row.mapping, ["matched", "different", "unverified"] as const, "recipient check") : undefined;
    requireThat(mapping !== undefined || row.mapping === undefined, "Unexpected mapping evidence.");
    requireThat(!mapping || mapping === "unverified" || matches + other > 0,
      "A recipient check needs a test record.");
    const digest = row.digest;
    requireThat((row.available && typeof digest === "string" && /^[a-f0-9]{64}$/.test(digest)) ||
      (!row.available && digest === null), "A digest of the observed event identifiers is required.");
    // A complete contradictory reading must remain visible, including replacement
    // of the only record with a different identifier. Preserve both via history.
    const old = probe.receipt;
    const prior = old?.available && old.digest
      ? { matches: old.matches, other: old.other, digest: old.digest } : old?.previous;
    if (!row.available) {
      probe.receipt = { available: false, matches: 0, other: 0, digest: null,
        ...(row.retryConflict ? { retryConflict: true as const } : {}),
        ...(prior ? { previous: prior } : {}) };
      return;
    }
    const conflict = prior && (matches < prior.matches || other < prior.other ||
      ((matches === prior.matches && other === prior.other) !== (digest === prior.digest)));
    probe.receipt = { available: true, matches, other, digest,
      ...(mapping ? { mapping } : {}),
      ...(row.reused ? { reused: true as const } : {}), ...(conflict ? { conflict: true as const } : {}) };
  });
  const reused = run.probes.filter(p => p.receipt?.reused).length;
  requireThat(!reused || reused === WIDTHS.length, "A shared record needs evidence at both widths.");
  const seen = run.probes.map(p => p.receipt?.digest).filter(Boolean);
  requireThat(seen.length === new Set(seen).size, "Different traces need distinct receipt evidence.");
  requireThat(before !== JSON.stringify(run.probes), "No additional receipt evidence.", 409);
  run.observedAt = now;
  run.receiptPolicy = policy;
  const decision = evaluate(run.probes, run.release);
  if (decision.status === "verified" && !currentEvidence(run, t.spec.mode)) {
    decision.status = "unknown";
    decision.reason = "legacy_review";
  }
  if (previouslyVerified) requireThat(decision.status === "blocked" || decision.reason === "receipt_unknown",
    "No new contradictory evidence.", 409);
  const lostAfterAcceptance = t.status === "accepted" && decision.reason === "receipt_unknown";
  t.status = decision.status;
  t.reason = decision.reason;
  if (lostAfterAcceptance) {
    // Missing evidence withdraws this handover without alleging a lost signup.
    t.status = "reopened";
    t.reopenCount++;
  }
  if (decision.status === "blocked") {
    t.firstFailure ??= { release: run.release, reason: decision.reason };
    if (t.lastAccepted) {
      t.status = "reopened";
      t.reopenCount++;
    }
  }
}

export const actors = {
  propose: "operator", authorize: "operator", reconcile: "operator", repair: "operator",
  accept: "reviewer", reject: "reviewer", reopen: "reviewer", cost: "operator", revoke: "operator",
  claim: "browser", arm: "browser", browser: "browser", receipts: "receiver",
} as const;
export type Action = keyof typeof actors;

export function transition(
  previous: Ticket | null, scope: Scope, action: Action, data: Payload, now: number,
  random: () => string = () => crypto.randomUUID().replaceAll("-", ""),
): Ticket {
  if (action === "propose") {
    requireThat(!previous, "Issue already exists.", 409);
    const spec = specification(data, scope);
    requireThat(spec.reviewer === scope.reviewer, "The configured reviewer must match the approved reviewer.", 409);
    return {
      protocol: PROTOCOL, spec, status: "proposed", createdAt: now, retainUntil: now + spec.retainDays * 86400000,
      attempts: 0, reopenCount: 0, reason: "permission_required",
      costs: { humanMinutes: 0, directCents: 0, recordedRuns: 0 },
    };
  }
  requireThat(previous, "Issue not found.", 404);
  requireThat(now < previous.retainUntil && previous.status !== "revoked", "Expired or revoked.", 410);
  const t = structuredClone(previous);
  const status = effective(t, now);
  if (action === "revoke") {
    only(data, "reference");
    t.status = "revoked";
    t.reason = code(data.reference, "Revocation reference");
    return t;
  }
  requireThat(compatible(t.spec, scope), "Pilot settings changed. Revoke and propose a new issue.", 409);
  const run = t.run;
  if (action === "authorize") {
    only(data, "release", "permission", "minutes", "sandboxConfirmed", "readiness");
    requireThat(!["authorized", "running", "awaiting", "verified"].includes(status),
      "Finish or revoke the current review first.", 409);
    requireThat(!needsReconciliation(run), "Reconcile any prior effects before another submission.", 409);
    requireThat(!run?.startedAt || t.costRun === run.id, "Record the prior run’s delivery costs first.", 409);
    requireThat(t.attempts < t.spec.maxRuns, "Run limit reached.", 409);
    requireThat(data.sandboxConfirmed === true, "Approve an isolated preview and synthetic destination.");
    const minutes = integer(data.minutes, 5, 1440, "Authorization minutes");
    const release = code(data.release, "Release");
    const permission = code(data.permission, "Approval reference");
    requireThat(scope.mode === "pilot" || data.readiness === undefined, "No client records in a rehearsal.");
    const checked = scope.mode === "pilot" ? readiness(data.readiness, scope.reviewer) : undefined;
    requireThat(!run || run.permission.toLowerCase() !== permission.toLowerCase(), "A new authorization reference is required.", 409);
    if (run && scope.mode === "pilot" && run.release === release && run.startedAt) {
      requireThat(!["accepted", "blocked", "reopened"].includes(status),
        "Review the existing evidence. A settled result requires a changed release.", 409);
    }
    t.run = {
      id: random(), release, permission, authorizedAt: now,
      ...(checked ? { readiness: checked } : {}),
      expiresAt: Math.min(t.retainUntil, now + minutes * 60000), probes: [],
    };
    t.status = "authorized";
    t.reason = "ready";
    delete t.review;
    return t;
  }
  requireThat(run, "Approval required.", 409);
  if (action === "reconcile") {
    only(data, "reference", "confirmed");
    requireThat(needsReconciliation(run) && !["running", "awaiting"].includes(status) &&
      data.confirmed === true, "No unresolved run or confirmation missing.", 409);
    run.resolvedBy = code(data.reference, "Reconciliation reference");
    t.status = status;
    return t;
  }
  if (action === "cost") {
    only(data, "run", "humanMinutes", "directCents");
    requireThat(!["running", "awaiting"].includes(status), "Wait for the current observations.", 409);
    requireThat(data.run === run.id && !!run.startedAt && t.costRun !== run.id, "Costs already recorded or wrong run.", 409);
    t.costs.humanMinutes += integer(data.humanMinutes, 0, 10080, "Labor minutes");
    t.costs.directCents += integer(data.directCents, 0, 10000000, "Non-labor cents");
    t.costs.recordedRuns++;
    t.costRun = run.id;
    return t;
  }
  if (action === "reopen") {
    only(data, "reference");
    requireThat(status === "accepted", "Only an accepted issue can reopen.", 409);
    t.status = "reopened";
    t.reason = "reviewer_reopened";
    t.reopenCount++;
    t.review = { accepted: false, reference: code(data.reference, "Reopen reference"), at: now, reason: t.reason };
    return t;
  }
  if (action === "repair") {
    only(data, "reference");
    requireThat(status === "blocked" || status === "reopened", "Reproduce the problem first.", 409);
    t.repair = { reference: code(data.reference, "Draft repair"), release: run.release };
    return t;
  }
  requireThat(now < run.expiresAt, "Approval expired.", 410);
  if (action === "claim") {
    only(data, "run");
    if (scope.mode === "pilot") readiness(run.readiness, scope.reviewer);
    requireThat(status === "authorized" && data.run === run.id, "Claim is stale or already used.", 409);
    requireThat(run.expiresAt - now > (t.spec.windowSeconds + 90) * 1000, "Insufficient time left.", 409);
    run.probes = WIDTHS.map(width => ({ width, trace: random() }));
    run.startedAt = now;
    run.leaseUntil = now + 90000;
    t.attempts++;
    t.status = "running";
    t.reason = "browser_pending";
  } else if (action === "arm") {
    only(data, "run", "width", "trace", "release");
    if (scope.mode === "pilot") readiness(run.readiness, scope.reviewer);
    requireThat(status === "running" && run.id === data.run && run.release === data.release,
      "The browser lease or release changed.", 409);
    const probe = run.probes.find(p => p.trace === data.trace && p.width === data.width);
    requireThat(probe && !probe.armedAt, "Submission already reserved or outside scope.", 409);
    requireThat(run.expiresAt - now > (t.spec.windowSeconds + 15) * 1000, "Insufficient time left.", 409);
    probe.armedAt = now;
    run.leaseUntil = Math.min(run.expiresAt, now + 90000);
  } else if (action === "browser") {
    requireThat(status === "running", "Browser lease expired. Reconcile before another run.", 409);
    browserResult(t, run, data, now);
  } else if (action === "receipts") {
    receiverResult(t, run, data, now);
  } else {
    only(data, "reviewer", "reference", "run", "visualReview");
    requireThat(status === "verified" && run.id === data.run && data.reviewer === t.spec.reviewer,
      "A current verified run and the designated reviewer are required.", 409);
    const reference = code(data.reference, "Review reference");
    requireThat(reference.toLowerCase() !== run.permission.toLowerCase(), "Provide independent review evidence.");
    const accepted = action === "accept";
    if (accepted) {
      requireThat(currentEvidence(run, t.spec.mode), "A fresh display and reply check is required.", 409);
      if (t.spec.mode === "pilot") requireThat(data.visualReview === true,
        "The designated reviewer must check the visible form and reply on this release.");
    }
    requireThat(data.visualReview === undefined || (accepted && data.visualReview === true),
      "Unexpected visual review.");
    t.review = { reference, at: now, accepted, reason: accepted ? "signed_off" : "review_declined",
      ...(data.visualReview === true ? { visualReview: true as const } : {}) };
    t.status = accepted ? "accepted" : "blocked";
    t.reason = t.review.reason;
    if (accepted) t.lastAccepted = { release: run.release, at: now, reference };
  }
  return t;
}
