import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync(new URL("../src/delivery/model.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
const { effective, evaluate, transition, needsReconciliation, receiptWindow } = await import("data:text/javascript;base64," + Buffer.from(js.outputText).toString("base64"));

const scope = { mode: "fixture", origin: "http://127.0.0.1:3001", space: "a", reviewer: "client1", destination: "sink", windowSeconds: 5 };
const criteria = { ...{ reviewer: scope.reviewer }, kind: "newsletter", task: "lead", path: "/form", form: "id",
  labels: ["Email"], button: "Send", confirmation: "Success", maxRuns: 1, retainDays: 7 };
const approval = { release: "r1", permission: "go", minutes: 5, sandboxConfirmed: true };
const start = 1700000000000;
const proposed = transition(null, scope, "propose", criteria, start);
const allowed = transition(proposed, scope, "authorize", approval, start);

test("only one receipt and a confirmed control at both widths permit a positive result", () => {
  const states = [];
  for (const signal of ["confirmed", "version_mismatch", "outside_scope", "missing_field", "unavailable", "hidden_control",
    "visibility_unknown", "no_confirmation", "low_contrast", "contrast_unknown", "unsupported_form", "layout_review", "confirmation_changed"]) {
    for (const r of [null, [0,0], [1,0], [1,1], [2,0], [0,1], [2,3]]) {
      const browser = { signal, release: "r1" };
      const receipt = { available: Boolean(r), matches: r?.[0] ?? 0, other: r?.[1] ?? 0 };
      states.push({ browser, receipt, ok: signal === "confirmed" && !!r && r[0] === 1 && r[1] === 0 });
    }
  }
  for (const a of states) for (const b of states) {
    const answer = evaluate([{ ...a, width: 390 }, { ...b, width: 1280 }], "r1");
    assert.equal(answer.status === "verified", a.ok && b.ok);
    if (a.receipt.other || b.receipt.other || a.receipt.matches > 1 || b.receipt.matches > 1)
      assert.equal(answer.status, "blocked");
  }
});
test("old evidence cannot qualify and pilot sign-off requires a separate visual check", () => {
  const company = { ...scope, mode: "pilot", origin: "https://preview.example" };
  let ticket = transition(null, company, "propose", criteria, start);
  const readiness = { planDigest: "a".repeat(64), owner: "delivery", incidentOwner: "ops", safetyRef: "scope1",
    erasureRef: "erase1", clearance: true, isolation: true, cleanup: true };
  assert.throws(() => transition(null, company, "propose", { ...criteria, maxRuns: 3 }, start));
  assert.throws(() => transition(ticket, company, "authorize", approval, start));
  for (const patch of [{ owner: "CLIENT1" }, { safetyRef: "UNSET" }, { isolation: false },
    { clearance: false }, { cleanup: false }, { planDigest: "short" }, { erasureRef: "" }, { email: "extra" }]) {
    assert.throws(() => transition(ticket, company, "authorize", { ...approval, readiness: { ...readiness, ...patch } }, start));
  }
  ticket = transition(ticket, company, "authorize", { ...approval, readiness }, start);
  const run = ticket.run.id;
  ticket = transition(ticket, company, "claim", { run }, start);
  const pairs = ticket.run.probes;
  for (const pair of pairs) ticket = transition(ticket, company, "arm", { run, ...pair, release: "r1" }, start + 1);
  const probes = pairs.map(p => ({ ...p, signal: "confirmed", release: "r1", elapsedMs: 3000,
    labelIndex: 0, fingerprint: "a".repeat(64), stableMs: 2500, displayWidths: [340, 768, 1440] }));
  const tool = { runner: "1.2.0", browser: "Chromium-151.0" };
  assert.throws(() => transition(ticket, company, "browser", { run, probes, tool }, start + 2500), /evidence/);
  ticket = transition(ticket, company, "browser", { run, probes, tool }, start + 3000);
  const receipt = { run, probes: pairs.map((p, i) => ({ ...p, matches: 1, available: true, other: 0,
    digest: String(i).repeat(64) })) };
  ticket = transition(ticket, company, "receipts", receipt, start + 9000);
  const decision = { reviewer: company.reviewer, run, reference: "human" };
  assert.throws(() => transition(ticket, company, "accept", decision, start + 9500), /visible/);
  assert.throws(() => transition(ticket, company, "accept", { ...decision, visualReview: 1 }, start + 9500), /visible/);
  assert.equal(transition(ticket, company, "reject", decision, start + 9500).status, "blocked");
  const signed = transition(ticket, company, "accept", { ...decision, visualReview: true }, start + 9500);
  assert.equal(signed.review.visualReview, true);
  assert.throws(() => transition(ticket, company, "accept", { ...decision,
    reference: approval.permission.toUpperCase(), visualReview: true }, start + 9500), /independent/);
  const costed = transition(signed, company, "cost", { run, humanMinutes: 5, directCents: 0 }, start + 10000);
  const ready = { ...costed, spec: { ...costed.spec, maxRuns: 2 } };
  const again = { ...approval, readiness, permission: "go-again" };
  assert.throws(() => transition(ready, company, "authorize", again, start + 11000), /changed release/);
  assert.throws(() => transition(ready, company, "authorize", { ...again, release: "r2", permission: "GO" }, start + 11000), /new authorization/);
  assert.equal(transition(ready, company, "authorize", { ...again, release: "r2" }, start + 11000).status, "authorized");
  const legacy = structuredClone(ticket);
  legacy.run.tool.runner = "1.1.0";
  assert.equal(effective(legacy, start + 9500), "unknown");
  assert.throws(() => transition(legacy, company, "accept", { ...decision, visualReview: true }, start + 9500), /verified/);
});
test("interrupted lease, expiry, release changes and the run allowance fail closed", () => {
  const run = allowed.run.id;
  const started = transition(allowed, scope, "claim", { run }, start);
  const after = start + 90001;
  assert.equal(effective(started, after), "unknown");
  assert.equal(effective(allowed, start + 300000), "expired");
  assert.throws(() => transition(started, scope, "browser", { run }, after), /lease/);
  assert.throws(() => transition(started, scope, "authorize", approval, after), /Reconcile/);
  assert.throws(() => transition(allowed, { ...scope, origin: "http://127.0.0.1:3002" }, "claim", { run }, start), /changed/);
  assert.throws(() => transition(allowed, scope, "claim", { run }, start + 300000), /expired/);
  assert.equal(needsReconciliation(started.run), true);
  const reconciled = transition(started, scope, "reconcile", { reference: "safe", confirmed: true }, after);
  const counted = transition(reconciled, scope, "cost", { run, humanMinutes: 10, directCents: 8 }, after);
  assert.throws(() => transition(counted, scope, "authorize", { ...approval, permission: "go2" }, after), /limit/);
  assert.throws(() => transition(reconciled, scope, "claim", { run }, after), /stale/);
  assert.equal(started.run.resolvedBy, undefined);
  assert.equal(allowed.attempts, 0);
});
test("the observer cannot certify submissions which lack a one-time reservation", () => {
  const run = allowed.run.id;
  const started = transition(allowed, scope, "claim", { run }, start);
  const probes = started.run.probes.map(p => ({ ...p, signal: "confirmed", release: "r1",
    elapsedMs: 12, labelIndex: 0, fingerprint: "1".repeat(64) }));
  const tool = { runner: "1.0.0", browser: "Chromium-151.0" };
  assert.throws(() => transition(started, scope, "browser", { run, probes, tool }, start), /evidence/);
  assert.throws(() => transition(started, scope, "arm", { run, ...started.run.probes[0], release: "r2" }, start), /release/);
});

test("a lost browser report allows late receipt reads only, never approval or another claim", () => {
  const run = allowed.run.id;
  const started = transition(allowed, scope, "claim", { run }, start);
  assert.equal(receiptWindow(started, start + 95000), undefined);
  const armed = transition(started, scope, "arm", { run, ...started.run.probes[0], release: "r1" }, start + 50);
  const latest = transition(armed, scope, "arm", { run, ...started.run.probes[1], release: "r1" }, start + 150);
  const after = latest.run.leaseUntil + 5000;
  const probes = started.run.probes.map(({ trace, width }, i) =>
    ({ trace, width, available: true, matches: 1, other: 0, digest: String(i).repeat(64) }));
  assert.equal(receiptWindow(latest, latest.run.leaseUntil - 1), undefined);
  assert.equal(receiptWindow(latest, latest.run.leaseUntil), after);
  assert.throws(() => transition(latest, scope, "receipts", { run, probes }, after - 1), /still open/);
  assert.throws(() => transition(latest, scope, "receipts", { run:"other", probes }, after), /matching/);
  const read = transition(latest, scope, "receipts", { run, probes }, after);
  assert.equal(read.status, "unknown");
  assert.equal(read.reason, "unobserved");
  assert.equal(read.run.reportedAt, undefined);
  assert.equal(read.run.observeAfter, after);
  assert.equal(receiptWindow(read, after), after);
  assert.ok(read.run.probes.every(p=>!p.browser && p.receipt.matches === 1));
  assert.equal(needsReconciliation(read.run), true);
  assert.throws(() => transition(read, scope, "claim", { run }, after), /stale/);
  assert.throws(() => transition(read, scope, "accept", { run, reviewer: scope.reviewer, reference:"sign" }, after), /verified/);
  assert.throws(() => transition(read, scope, "authorize", approval, after), /Reconcile/);
  assert.equal(receiptWindow(read, read.run.expiresAt), undefined);
  const cleared = transition(read, scope, "reconcile", { reference:"case1", confirmed:true }, after);
  assert.equal(receiptWindow(cleared, after), undefined);
  const revoked = transition(read, scope, "revoke", { reference:"stop" }, after);
  assert.equal(receiptWindow(revoked, after), undefined);
  assert.throws(() => transition(revoked, scope, "receipts", { run, probes }, after), /revoked/);
  const changed = [{ ...probes[0], other:1, digest:"a".repeat(64) }, probes[1]];
  const contradicted = transition(read, scope, "receipts", { run, probes: changed }, after + 1);
  assert.equal(contradicted.status,"blocked");
  assert.equal(contradicted.reason,"misrouted");
});
