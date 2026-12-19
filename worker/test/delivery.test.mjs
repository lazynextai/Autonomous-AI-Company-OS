import { test } from "node:test";
import { strict as assert } from "node:assert";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { pilot } from "../scripts/pilot-runtime.mjs";

const proposal = {
  kind: "newsletter", task: "WEB-41", path: "/landing", form: "newsletter", labels: ["Email", "Work email"],
  button: "Subscribe", confirmation: "Subscribed", reviewer: "review-1", maxRuns: 2, retainDays: 7,
};
const approval = {
  release: "build-101", permission: "permit-1", minutes: 10, sandboxConfirmed: true,
};
const cmd = (action, revision, data) => ({ action, revision, data, operation: randomUUID() });

test("a dashboard bound to the wrong workspace cannot read or create a check", async (t) => {
  for (const mode of ["pilot", "fixture"]) {
    const p = await create(t, mode === "pilot" ? {
      DELIVERY_MODE: mode, DELIVERY_PREVIEW_ORIGIN: "https://preview.example.invalid", DELIVERY_WINDOW_SECONDS: "5",
    } : {});
    const options = expected => ({ headers: {
      authorization: "Bearer " + p.bindings.DELIVERY_OPERATOR_TOKEN,
      "content-type": "application/json", "x-lazynext-expected-mode": expected,
    } });
    const wrong = options(mode === "fixture" ? "pilot" : "fixture");
    await read(p.request("operator", "board", undefined, wrong), 409);
    await read(p.request("operator", "tickets/A", cmd("propose", 0, proposal), wrong), 409);
    const board = await read(p.request("operator", "board", undefined, options(mode)));
    assert.equal(board.scope.mode, mode);
    assert.deepEqual(board.items, []);
  }
});
async function read(response, expected = 200) {
  const r = await response;
  const value = await r.json();
  assert.equal(r.status, expected, "Expected " + expected + ", got " + r.status + " " + (value.error ?? ""));
  assert.match(r.headers.get("cache-control"), /no-store/);
  assert.equal(r.headers.get("access-control-allow-origin"), null);
  return value;
}
async function create(t, settings) {
  const p = await pilot(settings);
  t.after(() => p.close());
  return p;
}
async function approved(p, id = "A", params = {}) {
  const send = (role, command, status) => read(p.request(role, "tickets/" + id, command), status);
  await send("operator", cmd("propose", 0, { ...proposal, ...params }));
  await send("operator", cmd("authorize", 1, approval));
  const job = await read(p.request("browser", "jobs/" + id));
  return { run: job.run, send, job };
}
async function observed(p, id = "A") {
  const { run, send, job } = await approved(p, id);
  const claim = cmd("claim", 2, { run });
  const { probes } = await send("browser", claim);
  await send("browser", claim, 409);
  let revision = 3;
  for (const { width, trace } of probes) {
    const arm = cmd("arm", revision, { run, width, trace, release: job.release });
    await send("browser", arm);
    revision++;
    await send("browser", arm, 409);
    await send("browser", { ...arm, revision, operation: randomUUID() }, 409);
  }
  const results = probes.map(({ trace, width }) => ({
    trace, width, release: job.release, labelIndex: 0, elapsedMs: 3100, signal: "confirmed",
    stableMs: 2500, displayWidths: [340, 768, 1440], fingerprint:
      createHash("sha256").update(JSON.stringify(["1.2.0", job.release, width, job.form, job.labels[0], job.button,
        job.confirmation, "/_lazynext/submit/" + job.form, 2500, [340, 768, 1440]])).digest("hex"),
  }));
  const tool = { runner: "1.2.0", browser: "Chromium-151.0" };
  const sendPage = data => send("browser", cmd("browser", revision, { run, tool, probes: data }), 400);
  await pause(2520);
  for (const patch of [
    { stableMs: 2499 }, { stableMs: undefined }, { elapsedMs: 5 }, { displayWidths: [340, 340, 1440] },
    { displayWidths: undefined }, { reviewWidth: 768 },
  ]) await sendPage([results[0], { ...results[1], ...patch }]);
  await send("browser", cmd("browser", revision, { run, tool: { ...tool, runner: "1.1.0" }, probes: results }), 400);
  await sendPage([results[0]]);
  await sendPage([results[0], { ...results[1], release: "old" }]);
  await sendPage([results[0], { ...results[1], fingerprint: null }]);
  await sendPage([results[0], { ...results[1], labelIndex: 1 }]);
  await sendPage([results[0], { ...results[1], fingerprint: results[0].fingerprint }]);
  await sendPage([results[0], { ...results[1], html: "<script>" }]);
  await send("browser", cmd("browser", revision, { run, tool, probes: results }));
  const receipt = (patches = []) => ({ run, policy: "pair/1", probes: probes.map((probe, i) =>
    ({ ...probe, matches: 1, other: 0, available: true, digest: (i ? "b" : "a").repeat(64), ...patches[i] })) });
  return { receipt, send, run, job, probes };
}

test("default-off workspace and distinct scoped role credentials", async t => {
  const key = "a".repeat(64);
  for (const settings of [
    { DELIVERY_OPERATOR_TOKEN: key, DELIVERY_BROWSER_TOKEN: key },
    { DELIVERY_MODE: "pilot", DELIVERY_WINDOW_SECONDS: "15" },
    { DELIVERY_PREVIEW_ORIGIN: "https://example.org/other" },
    { DELIVERY_REVIEWER_TOKEN: "" },
    { DELIVERY_RUN_LIMIT: "0" },
  ]) {
    const p = await pilot(settings);
    try { await read(p.request("operator", "board"), 503); }
    finally { await p.close(); }
  }
  const p = await create(t);
  await read(p.request("outsider", "board"), 401);
  for (const role of ["reviewer", "receiver", "browser"]) {
    await read(p.request(role, "board"), 403);
    await read(p.request(role, "export/A"), 403);
    await read(p.request(role, "tickets/A", cmd("propose", 0, proposal)), 403);
  }
  const head = await p.request("operator", "board", undefined, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  await read(p.request("operator", "board?after=a&after=b"), 400);
  await read(p.request("operator", "tickets/A", { data: "a".repeat(16384) }), 413);
  await read(p.request("operator", "tickets/A", cmd("__proto__", 0, proposal)), 400);
  await read(p.request("operator", "tickets/A", { ...cmd("propose", 0, proposal), role: "reviewer" }), 400);
});

test("approval pins scope, exact criteria and release before an exclusive claim", async t => {
  const p = await create(t);
  const act = (c, status) => read(p.request("operator", "tickets/A", c), status);
  for (const extra of [{ path: "//other" }, { path: "/a/../x" }, { labels: ["Email", "Email"] },
    { origin: "http://localhost" }, { labels: [] }, { maxRuns: 50 }, { retainDays: 0 }, { task: "a@b.example" }]) {
    await act(cmd("propose", 0, { ...proposal, ...extra }), 400);
  }
  await act(cmd("propose", 0, { ...proposal, reviewer: "other" }), 409);
  const first = cmd("propose", 0, proposal);
  assert.equal((await act(first)).revision, 1);
  assert.equal((await act(first)).replay, true);
  await act({ ...first, data: { ...proposal, kind: "booking" } }, 409);
  await act(cmd("authorize", 1, { ...approval, sandboxConfirmed: false }), 400);
  await act(cmd("authorize", 1, { ...approval, minutes: 9000 }), 400);
  await act(cmd("authorize", 1, approval));
  const job = await read(p.request("browser", "jobs/A"));
  assert.equal(job.permission, undefined);
  assert.equal(job.reviewer, undefined);
  await read(p.request("receiver", "jobs/A"), 409);
  await read(p.request("operator", "jobs/A"), 403);
  const race = await Promise.all(Array.from({ length: 8 }, () => p.request("browser", "tickets/A", cmd("claim", 2, { run: job.run }))));
  assert.deepEqual(race.map(r => r.status).sort(), [200,409,409,409,409,409,409,409]);
  const { probes } = await race.find(r => r.status === 200).json();
  assert.notEqual(probes[0].trace, probes[1].trace);
  assert.deepEqual(probes.map(p => p.width), [390, 1280]);
  assert.equal((await read(p.request("browser", "jobs/A"))).probes, undefined);
  const { send, run } = await approved(p, "B");
  await send("browser", cmd("claim", 2, { run }), 409);
  await act(cmd("revoke", 3, { reference: "stop-1" }));
  await read(p.request("browser", "jobs/A"), 410);
  await read(p.request("browser", "tickets/A", cmd("arm", 4,
    { ...probes[0], run: job.run, release: job.release })), 410);
  await send("browser", cmd("claim", 2, { run }));
});

test("destination evidence, independent acceptance, history verification and a late duplicate", async t => {
  const p = await create(t);
  const { send, run, receipt, probes } = await observed(p);
  const decision = { run, reviewer: proposal.reviewer, reference: "signed-1" };
  assert.equal((await read(p.request("receiver", "jobs/A"))).probes[0].trace, probes[0].trace);
  await send("reviewer", cmd("accept", 6, decision), 409);
  await send("receiver", cmd("receipts", 6, receipt()), 409);
  await pause(1030);
  const unavailable = receipt([{ available: false, matches: 0, digest: null }]);
  await send("receiver", cmd("receipts", 6, unavailable));
  const details = () => read(p.request("operator", "tickets/A"));
  assert.equal((await details()).status, "unknown");
  await send("receiver", cmd("receipts", 7, unavailable), 409);
  await send("receiver", cmd("receipts", 7, receipt([{ digest: "b".repeat(64) }])) , 400);
  await send("receiver", cmd("receipts", 7, receipt()));
  assert.equal((await details()).status, "verified");
  const client = await read(p.request("reviewer", "review/A"));
  assert.equal(client.probes[0].trace, undefined);
  assert.equal(client.status, "verified");
  await send("operator", cmd("accept", 8, decision), 403);
  await send("reviewer", cmd("accept", 8, { ...decision, reviewer: "unknown" }), 409);
  await send("reviewer", cmd("accept", 8, decision));
  const accepted = await details();
  assert.equal(accepted.status, "accepted");
  assert.equal(accepted.current.lastAccepted.release, approval.release);
  await send("receiver", cmd("receipts", 9, receipt()), 409);
  await send("receiver", cmd("receipts", 9, receipt([{ matches: 2, digest: "c".repeat(64) }])));
  const reopened = await details();
  assert.equal(reopened.status, "reopened");
  assert.equal(reopened.current.reason, "duplicate");
  assert.equal(reopened.current.reopenCount, 1);
  await send("operator", cmd("repair", 10, { reference: "PR-43" }));
  await send("operator", cmd("authorize", 11, { ...approval, permission: "permit-2" }), 409);
  await send("operator", cmd("reconcile", 11, { reference: "checked-1", confirmed: true }));
  await send("operator", cmd("authorize", 12, { ...approval, permission: "permit-2" }), 409);
  const cost = { run, humanMinutes: 12, directCents: 20 };
  await send("operator", cmd("cost", 12, cost));
  await send("operator", cmd("cost", 13, cost), 409);
  await send("operator", cmd("authorize", 13, approval), 409);
  await send("operator", cmd("authorize", 13, { ...approval, permission: "permit-2" }));
  const audit = await read(p.request("operator", "export/A"));
  assert.equal(audit.events.length, 14);
  assert.equal(audit.head, audit.events.at(-1).digest);
  assert.equal(audit.events[1].previous_hash, audit.events[0].digest);
  assert.equal(JSON.stringify(audit).includes(p.bindings.DELIVERY_OPERATOR_TOKEN), false);
  await p.db.prepare("UPDATE delivery_events SET snapshot='{}' WHERE ticket='A' AND revision=4").run();
  await read(p.request("operator", "export/A"), 409);
});

test("pilot isolation, daily limit, revocation and scoped deletion", async t => {
  const a = await create(t, { DELIVERY_RUN_LIMIT: "1" });
  const b = await create(t, { DELIVERY_SPACE: "agency-b" });
  const { send, run } = await approved(a);
  await read(b.request("operator", "tickets/A"), 404);
  await approved(b);
  await read(b.request("operator", "board", undefined, { headers: { authorization: "Bearer " + a.bindings.DELIVERY_OPERATOR_TOKEN } }), 401);
  await send("browser", cmd("claim", 2, { run }));
  const erase = (confirm, revision, status) => read(a.request("operator", "erase/A", { confirm, revision }), status);
  await erase("A", 3, 409);
  await send("operator", cmd("revoke", 3, { reference: "stop" }));
  const second = await approved(a, "B");
  await second.send("browser", cmd("claim", 2, { run: second.run }), 409);
  assert.equal((await read(a.request("operator", "board"))).runs24h, 1);
  await erase("B", 4, 400);
  await erase("A", 2, 409);
  const removed = await erase("A", 4);
  assert.equal(removed.deletedEvents, 4);
  assert.equal(removed.remaining, 0);
  assert.ok(removed.checkedAt <= Date.now());
  assert.equal((await read(a.request("operator", "board"))).runs24h, 1);
  await second.send("browser", cmd("claim", 2, { run: second.run }), 409);
  await read(a.request("operator", "export/A"), 404);
  assert.equal((await read(b.request("operator", "export/A"))).events.length, 2);
  await a.db.prepare("UPDATE delivery_events SET retain_until=1 WHERE space='agency-a'").run();
  await read(a.request("operator", "tickets/B"), 404);
  assert.equal((await read(a.request("operator", "board"))).items.length, 0);
  await (await a.mf.getWorker()).scheduled();
  assert.equal((await a.db.prepare("SELECT COUNT(*) AS n FROM delivery_events").first()).n, 0);
});


test("idle installations sweep expired practice work on an authorized proposal only", async t => {
  const p = await create(t);
  await approved(p, "old");
  await approved(p, "current");
  await approved(p, "separate");
  await p.db.prepare("UPDATE delivery_events SET retain_until=1 WHERE ticket='old'").run();
  await p.db.prepare("UPDATE delivery_events SET space='other',retain_until=1 WHERE ticket='separate'").run();
  const count = async ticket => (await p.db.prepare(
    "SELECT COUNT(*) AS n FROM delivery_events WHERE ticket=?",
  ).bind(ticket).first()).n;
  assert.equal((await read(p.request("operator", "board"))).items.length, 1);
  await read(p.request("browser", "tickets/new", cmd("propose", 0, proposal)), 403);
  assert.equal(await count("old"), 2);
  await approved(p, "new");
  assert.equal(await count("old"), 0);
  assert.equal(await count("current"), 2);
  assert.equal(await count("separate"), 2);
});

test("a replaced or lost receipt reopens the review, even if the count is unchanged", async t => {
  const p = await create(t);
  const pairs = [await observed(p, "TA"), await observed(p, "TB")];
  await pause(1050);
  for (let i = 0; i < pairs.length; i++) {
    const { send, receipt, run } = pairs[i];
    await send("receiver", cmd("receipts", 6, receipt()));
    await send("reviewer", cmd("accept", 7, { run, reviewer: proposal.reviewer, reference: "signed-1" }));
    await send("receiver", cmd("receipts", 8, receipt([{ digest: "c".repeat(64), matches: i }])));
    const reopened = await read(p.request("operator", "tickets/" + (i ? "TB" : "TA")));
    assert.equal(reopened.status, "reopened");
    assert.equal(reopened.current.reason, "receipt_changed");
    assert.equal(reopened.reconcile, true);
    await send("reviewer", cmd("accept", 9, { run, reviewer: proposal.reviewer, reference: "signed-2" }), 409);
  }
});

test("an earlier permit cannot be recycled by changing case after an intervening review", async t => {
  const p = await create(t);
  const { send } = await approved(p, "perms", { maxRuns: 3 });
  let revision = 2;
  for (const n of [1, 2]) {
    const { run, release } = await read(p.request("browser", "jobs/perms"));
    const { probes } = await send("browser", cmd("claim", revision++, { run }));
    await send("browser", cmd("browser", revision++, {
      run, tool: { runner: "1.2.0", browser: "Chromium-151.0" },
      probes: probes.map(probe => ({ ...probe, release, signal: "missing_field",
        labelIndex: null, fingerprint: null, elapsedMs: 1 })),
    }));
    await pause(1050);
    await send("receiver", cmd("receipts", revision++, { run, policy: "pair/1", probes: probes.map((probe, i) => ({
      ...probe, available: true, matches: 0, other: 0, digest: String(i+1).repeat(64),
    })) }));
    await send("operator", cmd("cost", revision++, { run, humanMinutes: 5, directCents: 0 }));
    if (n === 1) await send("operator", cmd("authorize", revision++,
      { ...approval, permission: "permit-2", release: "build-102" }));
  }
  for (const permission of ["permit-1", "PERMIT-1", "PERMIT-2"]) {
    await send("operator", cmd("authorize", revision, { ...approval, permission, release: "build-103" }), 409);
  }
  await send("operator", cmd("authorize", revision, { ...approval, permission: "permit-3", release: "build-103" }));
});
