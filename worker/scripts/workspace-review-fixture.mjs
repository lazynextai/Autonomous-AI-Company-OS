// In-memory, invented cases only. Python supplies the real compiled plan over
// stdin. No listener, real preview, provider configuration or outbound requests.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { workspace } from "./workspace-runtime.mjs";

const space = "LN-" + "c".repeat(32);
const w = await workspace({ pilotCompany: space });
const stdin = createInterface({ input: process.stdin });
const lines = stdin[Symbol.asyncIterator]();
const read = async () => JSON.parse((await lines.next()).value);
const write = (value) => process.stdout.write(JSON.stringify(value) + "\n");
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const owner = await w.login();
const api = async (path, data, who = owner, expected = 200) => {
  const reply = await w.call(path, who, data);
  const result = await reply.json();
  assert.equal(reply.status, expected, result.error);
  return result;
};
try {
  await w.db
    .prepare("INSERT INTO work_spaces VALUES(?,?,?,?,1,?)")
    .bind(space, "Invented studio", "agency-accessibility", "Review invented signups.", Date.now())
    .run();
  const { id } = await api(
    "/api/jobs",
    {
      space,
      request: {
        kind: "pilot",
        title: "Example review",
        request: "Review the sample repair and two other forms.",
        success: "All forms produce one matching record at each width.",
      },
    },
    owner,
    201,
  );
  const path = "/api/jobs/" + id;
  let rev = 1;
  const change = async (action, data, who = owner, status = 200) => {
    const value = await api(path, { action, data, revision: rev }, who, status);
    if (status === 200) rev = value.revision;
    return value;
  };
  const invite = async (role) =>
    w.login((await change("invite", { role, verified: true, recipient: "example-" + role })).pass);
  const reviewer = await invite("reviewer");
  const customer = await invite("client");
  await change("plan", {
    scope: "Test three invented cases",
    due: "2099-04-09",
    maxMinutes: 120,
    maxCents: 1000,
    items: [{ label: "Review the three forms", role: "owner", specialty: "qa" }],
  });
  const { ticket } = await api(path);
  const previous = new Map();
  let firstProof;
  for (const round of [1, 2]) {
    write({ project: id, ticket });
    const { plan, digest: planDigest, inboxPlan } = await read();
    const configure = (review) => w.configure(review, undefined, undefined, "ready", inboxPlan);
    const { release, checks, authority } = plan;
    assert.equal(checks.length, 3);
    assert.equal(checks[0].issue, ticket);
    await change("release", { release, planDigest });
    assert.equal((await api(path)).ticket, ticket);
    assert.equal((await api(path)).checkReady, false);
    const histories = [];
    for (const { issue, proposal } of checks) {
      let revision = previous.get(issue)?.length ?? 0;
      const send = (role, action, data) => w.delivery(role, issue, action, revision++, data);
      if (round === 1) await send("operator", "propose", proposal);
      const { owner, incidentOwner, safetyRef, erasureRef } = authority;
      await send("operator", "authorize", {
        release,
        permission: "sample-permit-" + round,
        minutes: 10,
        sandboxConfirmed: true,
        readiness: {
          planDigest,
          owner,
          incidentOwner,
          safetyRef,
          erasureRef,
          clearance: true,
          isolation: true,
          cleanup: true,
        },
      });
      const run = (await w.delivery("operator", issue)).current.run.id;
      const { probes } = await send("browser", "claim", { run });
      for (const { trace, width } of probes) await send("browser", "arm", { run, trace, width, release });
      const initial = new Map();
      for (const { trace } of probes) initial.set(trace, await w.addRecord(trace, release));
      histories.push({ issue, proposal, run, probes, send, initial });
      await delay(2600);
      const { form, labels, button, confirmation } = proposal;
      const reports = probes.map(({ width, trace }) => ({
        width,
        trace,
        release,
        signal: "confirmed",
        labelIndex: 0,
        elapsedMs: 3100,
        stableMs: 2500,
        displayWidths: [340, 768, 1440],
        fingerprint: digest([
          "1.2.0",
          release,
          width,
          form,
          labels[0],
          button,
          confirmation,
          "/_lazynext/submit/" + form,
          2500,
          [340, 768, 1440],
        ]),
      }));
      await send("browser", "browser", {
        run,
        tool: { runner: "1.2.0", browser: "Chromium-151.0" },
        probes: reports,
      });
    }
    await delay(5100);
    const docs = {},
      heads = {};
    for (const { issue, run, probes, send, initial } of histories) {
      await send("receiver", "receipts", {
        policy: "pair/2",
        run,
        probes: probes.map(({ width, trace }) => ({
          width,
          trace,
          available: true,
          matches: 1,
          other: 0,
          mapping: "matched",
          digest: digest(["pair/2", trace, [["sample-" + trace, "test-list", release,
            initial.get(trace).created, initial.get(trace).expires, "matched"]]]),
        })),
      });
      await send("reviewer", "accept", {
        run,
        reviewer: "review-1",
        reference: "review-" + round + "-" + issue,
        visualReview: true,
      });
      heads[issue] = (await send("operator", "cost", { run, humanMinutes: 10, directCents: 5 })).digest;
      docs[issue] = await w.evidence(issue);
      const history = docs[issue].events;
      if (round === 2) {
        const old = previous.get(issue);
        assert.deepEqual(history.slice(0, old.length), old);
        await assert.rejects(
          w.delivery("operator", issue, "authorize", history.length, {
            release: "third",
            minutes: 10,
            permission: "p3",
            sandboxConfirmed: true,
          }),
          /Run limit reached/,
        );
      }
      previous.set(issue, history);
    }
    if (round === 1)
      await change("task", { index: 0, result: "All six observations recorded.", minutes: 30, cents: 15 });
    await change("draft", {
      text: "Three invented forms each had two matching records on " + release + ".",
      sources: "Three private review records",
      limits: "No real mail or live website was checked.",
    });
    await change("submit", {}, owner, 409);
    write({ docs, heads });
    const pins = await read();
    for (const bad of [
      { ...pins, heads: pins.heads.slice(0, 1) },
      { ...pins, heads: pins.heads.slice(0, 1), required: 1 },
      { ...pins, heads: [pins.heads[0], pins.heads[2], pins.heads[1]] },
      { ...pins, heads: pins.heads.map(([key, value], n) => [key, n === 2 ? "f".repeat(64) : value]) },
      { ...pins, project: "LN-" + "b".repeat(32) },
      { ...pins, release: "old-version" },
    ]) {
      await configure(bad);
      await change("submit", {}, owner, 409);
    }
    await configure(pins);
    await change("submit", {});
    await change("approve", { note: "Compared all three results." }, reviewer);
    await change("share", {});
    const handover = async (status = 200) => api(path + "/handover", undefined, customer, status);
    const shared = await handover();
    assert.equal(shared.handover.check.checkedTogether, 6);
    assert.equal((await api(path)).proof.setCheck.state, "aligned");
    assert.ok(!JSON.stringify(shared).includes(histories[0].probes[0].trace));
    assert.deepEqual(
      shared.handover.check.checks.map((c) => c.form),
      [1, 1, 2, 2, 3, 3],
    );
    assert.doesNotMatch(
      JSON.stringify(shared),
      /sample-permit|review-1|example-client|test-list|planDigest|safetyRef|heads/,
    );
    await change("accept", { note: "Example accepted after review." }, customer);
    const accepted = (await handover()).handover;
    assert.equal(accepted.status, "accepted");
    assert.equal(accepted.version, round);
    // Scope can be withdrawn independently after sign-off. Previously
    // approved results and a valid owner session cannot revive the grant.
    assert.doesNotMatch(JSON.stringify(accepted), /recheckRef|fixture-rechecks|allowRepeatedReads/);
    await w.configure(pins, undefined, undefined, "ready", { ...inboxPlan, allowRepeatedReads: false });
    await handover(409);
    assert.equal((await api(path)).proof.setCheck.state, "unavailable");
    assert.equal((await api(path, undefined, customer)).handover, null);
    await configure(pins);
    assert.deepEqual((await handover()).handover, accepted);
    if (round === 1) {
      firstProof = accepted.check.reference;
      await change("reopen", { note: "Check a new approved example version." });
      await handover(409);
      continue;
    }
    assert.notEqual(accepted.check.reference, firstProof);
    assert.equal((await api(path)).versions.length, 2);
    // Without touching any approval or controller history, remove just one
    // independent record on the third form. No old handover can be served.
    const lost = histories[2].probes[0].trace;
    const records = await w.records();
    const saved = await records.prepare("SELECT * FROM test_records WHERE trace=?").bind(lost).first();
    // Preserve all six identifiers, destinations and counts but change one
    // recipient after approval. This must stop even an accepted handover.
    for (const [value, state] of [["different", "recipient"], ["unverified", "unverified"]]) {
      await records.prepare("UPDATE test_records SET recipient_check=? WHERE trace=?").bind(value, lost).run();
      await handover(409);
      const held = await api(path);
      assert.equal(held.proof.setCheck.state, state);
      assert.equal(held.blocked, true);
      assert.ok(!JSON.stringify(held).includes(lost));
      assert.equal((await api(path, undefined, customer)).handover, null);
    }
    await records.prepare("UPDATE test_records SET recipient_check='matched',created_at=? WHERE trace=?")
      .bind(saved.created_at + 1, lost).run();
    await handover(409);
    assert.equal((await api(path)).proof.setCheck.state, "changed");
    await records.prepare("DELETE FROM test_records WHERE trace=?").bind(lost).run();
    await handover(409);
    assert.equal((await api(path, undefined, customer)).handover, null);
    assert.equal((await api(path)).proof.setCheck.state, "missing");
    // A new record with the same id has a different creation time.
    await w.addRecord(lost, release);
    await handover(409);
    assert.equal((await api(path)).proof.setCheck.state, "timing");
    // Reset only the disposable fixture between independent cases.
    await records.prepare("UPDATE test_records SET created_at=?,expires_at=?,event_id=? WHERE trace=?")
      .bind(saved.created_at, saved.expires_at, "substitute", lost).run();
    assert.equal((await api(path)).proof.setCheck.state, "changed");
    await handover(409);
    await records.prepare("UPDATE test_records SET event_id=?,destination=? WHERE trace=?")
      .bind(saved.event_id, "wrong", lost).run();
    assert.equal((await api(path)).proof.setCheck.state, "misrouted");
    await handover(409);
    await records.prepare("UPDATE test_records SET destination=? WHERE trace=?")
      .bind(saved.destination, lost).run();
    await handover();
    // No row edits, service mocks or changes to the signed-off version.
    // A failed retry alone must withdraw the existing three-form download.
    const retry = { id: saved.event_id, trace: lost, savedAlias: lost,
      release: saved.release, destination: saved.destination };
    assert.equal(await w.retryRecord(retry), 200);
    await handover();
    assert.equal(await w.retryRecord({ ...retry, release: "conflicting-release" }), 409);
    await handover(409);
    const disputed = await api(path);
    assert.equal(disputed.proof.setCheck.state, "retry_conflict");
    assert.equal(disputed.blocked, true);
    assert.ok(!JSON.stringify(disputed).includes(lost));
    assert.equal((await api(path, undefined, customer)).handover, null);
    assert.deepEqual(await records.prepare("SELECT * FROM test_records WHERE trace=?").bind(lost).first(), saved);
    // Remove only the injected condition in this disposable fixture so the
    // separate withdrawal below must work on its own.
    await records.prepare("DELETE FROM test_retry_conflicts WHERE trace=?").bind(lost).run();
    await handover();
    await histories[2].send("operator", "revoke", { reference: "withdrew-third-form" });
    await handover(409);
    assert.equal((await api(path, undefined, customer)).handover, null);
    assert.equal((await api(path)).blocked, true);
    assert.equal(w.external(), 0);
    write({ forms: 3, withdrawn: true, calls: w.external(), rounds: round });
  }
} finally {
  stdin.close();
  await w.close();
}
