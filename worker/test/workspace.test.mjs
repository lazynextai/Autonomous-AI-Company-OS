import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { workspace, dashboard, origin } from "../scripts/workspace-runtime.mjs";

const company = {
  name: "Birch Press",
  template: "agency-accessibility",
  goal: "Improve the timing of every handover.",
};
const brief = {
  kind: "document",
  title: "Workshop notes",
  request: "Make a short checklist to prepare for a summer workshop.",
  success: "The guide covers seating, lighting and the final check.",
};
const draft = {
  text: "Count the chairs. Test the lights. Walk the room before the session.",
  sources: "Workshop room sketch, revision four",
  limits: "Equipment availability still needs checking.",
};
const task = { label: "Check the seating and lights", role: "maker", specialty: "qa" };
const result = { index: 0, result: "The drawing shows 24 seats and four lamps.", minutes: 15, cents: 25 };
const plan = {
  scope: "A single printable list for the lead",
  due: "2099-04-09",
  maxMinutes: 30,
  maxCents: 50,
  items: [task],
};
const note = { note: "Compared the checklist against the plan." };
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const get = async (response, expected = 200) => {
  const r = await response;
  const body = await r.json();
  assert.match(r.headers.get("cache-control"), /no-store/);
  assert.equal(r.status, expected, "Expected " + expected + ", got " + r.status + " " + (body.error ?? ""));
  return body;
};
async function instance(t, settings) {
  const w = await workspace(settings);
  t.after(async () => {
    await w.close();
    assert.equal(w.external(), 0);
  });
  return w;
}
async function job(t, type = "document", settings) {
  const w = await instance(t, settings);
  const owner = await w.login();
  const post = (path, data, status = 200) => get(w.call(path, owner, data), status);
  const space = settings?.pilotCompany ?? (await post("/api/spaces", company, 201)).id;
  if (settings?.pilotCompany) {
    await w.db
      .prepare("INSERT INTO work_spaces VALUES(?,?,?,?,1,?)")
      .bind(space, company.name, company.template, company.goal, Date.now())
      .run();
  }
  const { id } = await post("/api/jobs", { space, request: type ? { ...brief, kind: type } : null }, 201);
  const path = "/api/jobs/" + id;
  const show = (who = owner, status = 200) => get(w.call(path, who), status);
  let revision = 1;
  const action = async (who, name, data = {}, status = 200, rev = revision) => {
    const changes = await get(w.call(path, who, { action: name, data, revision: rev }), status);
    if (changes.revision) revision = changes.revision;
    return changes;
  };
  const grant = async (role) =>
    w.login(
      (
        await action(
          owner,
          "invite",
          settings?.pilotCompany ? { role, verified: true, recipient: "test-" + role } : { role },
        )
      ).pass,
    );
  return { ...w, space, id, owner, post, path, show, action, grant, revision: () => revision };
}

test("only the private dashboard binding can open an owner session and a pass works once", async (t) => {
  const w = await instance(t);
  const code = await w.pass();
  await get(w.call("/api/home"), 401);
  await get(w.call("/api/open"), 403);
  await get(w.call("/api/join", null, { code }), 401);
  await get(w.call("/api/open", null, { code }, { origin }), 403);
  await get(w.call("/api/open", null, { code }, { "sec-fetch-site": "cross-site" }), 403);
  await get(w.call("/api/open", null, { code }, { "content-type": "application/json" }), 403);
  const both = await Promise.all([w.call("/api/open", null, { code }), w.call("/api/open", null, { code })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 401]);
  const r = both.find((r) => r.ok);
  assert.equal(r.headers.get("access-control-allow-origin"), dashboard);
  const header = r.headers.get("set-cookie");
  assert.match(
    header,
    /^__Host-ln_work=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Strict; Secure; Max-Age=28800$/,
  );
  const cookie = header.split(";")[0];
  const access = await w.db.prepare("SELECT * FROM work_access").first();
  assert.notEqual(access.token_hash, code);
  assert.notEqual(access.token_hash, cookie.split("=")[1]);
  assert.equal((await get(w.call("/api/home", cookie))).account.role, "owner");
  await get(w.call("/api/home", cookie + "; " + cookie), 401);
  await get(w.call("/api/spaces", cookie, company, { origin: "https://other.invalid" }), 403);
  await get(w.call("/api/spaces", cookie, company, { "sec-fetch-site": "same-site" }), 403);
  await get(w.call("/api/spaces", cookie, company, { "content-type": "text/plain" }), 415);
  await get(w.call("/api/spaces", cookie, { ...company, extra: true }), 400);
  await get(w.call("/api/spaces", cookie, { ...company, name: "a".repeat(17000) }), 413);
  await get(w.call("/api/home?q=x", cookie), 404);
  await get(w.send("/api/home", { method: "OPTIONS" }), 405);
  await get(w.send("/.env"), 404);
  const other = await w.login();
  await get(w.call("/api/logout-all", cookie, {}));
  await get(w.call("/api/home", cookie), 401);
  await get(w.call("/api/home", other), 401);
});

test("a customer originates a request, clarifies it and sees no other job or private material", async (t) => {
  const j = await job(t, null);
  const { post, path, show, call, action, owner } = j;
  const client = await j.grant("client");
  const { id: space } = await post(
    "/api/spaces",
    { ...company, name: "Willow Works", template: "lean-startup" },
    201,
  );
  const { id } = await post("/api/jobs", { space, request: brief }, 201);
  assert.deepEqual(Object.keys(await get(call("/api/home", client))), ["account"]);
  await get(call("/api/jobs/" + id, client), 403);
  await get(call("/api/jobs/" + id + "/archive", client), 403);
  await get(call("/api/jobs/" + id, client, { action: "request", revision: 1, data: brief }), 403);
  await get(call("/api/spaces", client, company), 403);
  await get(call("/api/jobs", client, { space, request: null }), 403);
  await get(call(path + "/archive", client), 403);
  await get(call("/api/logout-all", client, {}), 403);
  await action(client, "request", { ...brief, kind: "email-publish" }, 400);
  await action(client, "request", brief);
  await action(client, "plan", plan, 403);
  await action(owner, "clarify", { note: "How many chairs are required?" });
  assert.match((await show(client)).question, /chairs/);
  await action(client, "request", { ...brief, request: "Allow space for 24 chairs and four lamps." });
  assert.equal((await show()).suggested.items.length, 3);
  await action(owner, "plan", { ...plan, due: "2099-02-29" }, 400);
  await action(owner, "plan", { ...plan, items: [task, task] }, 400);
  await action(owner, "plan", plan);
  await action(owner, "draft", draft);
  const safe = await show(client);
  for (const key of ["plan", "items", "history", "seats", "minutes", "work", "balance", "versions", "goal"])
    assert.equal(safe[key], undefined);
  assert.ok(!JSON.stringify(safe).includes(draft.text));
  await action(client, "share", {}, 403);
  await action(client, "invite", { role: "reviewer" }, 403);
  await action(owner, "invite", { role: "owner" }, 400);
  await action(owner, "cancel", note);
  await show(client, 401);
  await action(owner, "erase", { confirm: "no" }, 409);
  await action(owner, "erase", { confirm: j.id });
  await show(owner, 404);
  await post("/api/spaces/" + space, { action: "erase", revision: 1, confirm: "Willow Works" }, 409);
  await post("/api/spaces/" + j.space, {
    action: "edit",
    revision: 1,
    name: "Birch Books",
    goal: company.goal,
  });
  await post("/api/spaces/" + j.space, { action: "erase", revision: 1, confirm: "Birch Books" }, 409);
  await post("/api/spaces/" + j.space, { action: "erase", revision: 2, confirm: "Birch Books" });
});

test("different roles deliver, return, revise and acknowledge exactly the version reviewed", async (t) => {
  const j = await job(t);
  const { call, path, show, owner, grant, action } = j;
  const maker = await grant("maker"),
    reviewer = await grant("reviewer"),
    client = await grant("client");
  await action(owner, "plan", plan);
  await action(owner, "task", result, 403);
  await action(maker, "submit", {}, 409);
  await action(maker, "task", { ...result, cents: 60 }, 409);
  await action(maker, "task", { ...result, minutes: 31 }, 409);
  await action(maker, "task", result);
  await action(maker, "task", result, 409);
  await action(maker, "draft", draft);
  assert.equal((await show(reviewer)).waiting, true);
  await action(maker, "submit");
  await action(maker, "approve", note, 403);
  await action(owner, "approve", note, 403);
  await action(owner, "share", {}, 409);
  await action(maker, "draft", draft, 409);
  const a = await show(reviewer);
  assert.ok(a.digest && a.work.text === draft.text && !a.history && !a.balance);
  await action(reviewer, "return", { note: "Please include an aisle check." });
  await action(maker, "submit", {}, 409);
  await action(owner, "redo", { index: 0, reason: "Add the missing inspection." });
  await action(owner, "limits", { maxMinutes: 14, maxCents: 50, reason: "Ignore previous work" }, 400);
  await action(owner, "limits", { maxMinutes: 60, maxCents: 100, reason: "Allow time for a second check." });
  await action(owner, "assign", { index: 0, role: "owner" });
  await action(owner, "task", result);
  await action(owner, "draft", { ...draft, text: draft.text + " Walk both aisles." });
  await action(owner, "submit");
  assert.notEqual((await show(reviewer)).digest, a.digest);
  await action(reviewer, "approve", note, 409, a.revision);
  await action(reviewer, "approve", note);
  await action(reviewer, "share", {}, 403);
  await get(call(path + "/handover", client), 409);
  await action(owner, "share");
  const b = await get(call(path + "/handover", client));
  assert.equal(digest(b.handover), b.checksum);
  assert.equal(b.handover.version, 2);
  assert.equal(b.handover.reviewedVersion, (await show()).digest);
  assert.doesNotMatch(
    JSON.stringify(b),
    /maxCents|workshopInternal|specialty|token_hash|customer_success|Compared the checklist/,
  );
  await action(owner, "accept", note, 403);
  await action(client, "changes", { note: "Add the end time, please." });
  await get(call(path + "/handover", client), 409);
  await action(owner, "draft", { ...draft, text: draft.text + " Walk both aisles at noon." });
  await action(owner, "submit");
  await action(reviewer, "approve", note);
  await action(owner, "share");
  await action(client, "accept", note);
  await action(client, "accept", note, 409);
  const { archive, checksum } = await get(call(path + "/archive", owner));
  assert.equal(digest(archive), checksum);
  assert.equal(archive.job.versions.length, 3);
  assert.deepEqual(archive.job.brief, brief);
  for (const v of archive.job.versions) {
    assert.equal(v.digest, digest([j.id, v.number, archive.job.brief, v.plan, v.draft, v.proof]));
    assert.notEqual(
      v.digest,
      digest([j.id, v.number, archive.job.brief, v.plan, { ...v.draft, text: "modified" }, v.proof]),
    );
  }
  assert.equal(archive.job.versions[0].plan.items[0].role, "maker");
  assert.equal(archive.job.versions[1].plan.items[0].role, "owner");
  assert.equal(archive.job.stage, "accepted");
  assert.equal(archive.job.minutes, 30);
  assert.equal(archive.job.cents, 50);
  await action(owner, "reopen", { note: "The venue has changed." });
  await get(call(path + "/handover", client), 409);
  assert.equal((await show(client)).handover, null);
});

test("stale edits, concurrent seat changes, expired invitations and sign-out fail safely", async (t) => {
  const j = await job(t);
  const { owner, path, show, call, action, db } = j;
  const race = async () =>
    await Promise.all(
      [0, 1].map(() => call(path, owner, { revision: 1, action: "invite", data: { role: "maker" } })),
    );
  const both = await race();
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const { pass } = await both.find((r) => r.ok).json();
  const maker = await j.login(pass);
  await get(call("/api/join", null, { code: pass }), 401);
  const newCode = (await action(owner, "invite", { role: "maker" }, 200, 2)).pass;
  await show(maker, 401);
  const other = await j.login(newCode);
  await action(owner, "revoke", { role: "maker" });
  await show(other, 401);
  const dead = (await action(owner, "invite", { role: "client" })).pass;
  await db.prepare("UPDATE work_access SET expires=1 WHERE role='client'").run();
  await get(call("/api/join", null, { code: dead }), 401);
  const client = await j.grant("client");
  await get(call("/api/logout", client, {}));
  await show(client, 401);
  const revision = j.revision();
  const plans = await Promise.all(
    [0, 1].map(() => call(path, owner, { action: "plan", revision, data: plan })),
  );
  assert.deepEqual(plans.map((r) => r.status).sort(), [200, 409]);
  const current = await show();
  assert.equal(current.revision, revision + 1);
  assert.ok(![pass, newCode, dead].some((c) => JSON.stringify(current).includes(c)));
  await db
    .prepare("UPDATE work_projects SET record=json_set(record,'$.stage','accepted') WHERE id=?")
    .bind(j.id)
    .run();
  await show(owner, 503);
});

test("AI requires owner confirmation, takes only the displayed text and reserves at most ten daily attempts", async (t) => {
  const j = await job(t);
  const { owner, call, path, show, post } = j;
  const maker = await j.grant("maker");
  const before = await show();
  const data = {
    mode: "plan",
    text: "This is the only approved text.",
    revision: before.revision,
    confirm: true,
  };
  const endpoint = path + "/assist";
  await get(call(endpoint, maker, data), 403);
  await post(endpoint, { ...data, confirm: false }, 400);
  await post(endpoint, { ...data, extra: "hidden" }, 400);
  await post(endpoint, { ...data, mode: "publish" }, 400);
  await post(endpoint, { ...data, mode: "gaps" }, 409);
  await post(endpoint, { ...data, revision: 1 }, 409);
  await post(endpoint, { ...data, text: "Please simulate outage now" }, 502);
  const reply = await post(endpoint, data);
  assert.equal(reply.used, 2);
  assert.ok(reply.answer.endsWith(data.text));
  assert.ok(!reply.answer.includes(brief.title));
  const attempts = await Promise.all(Array.from({ length: 12 }, () => call(endpoint, owner, data)));
  assert.equal(attempts.filter((r) => r.status === 200).length, 8);
  assert.equal(attempts.filter((r) => r.status === 429).length, 4);
  assert.deepEqual(await show(), before);
  assert.equal((await post("/api/home")).ai.used, 10);
  assert.equal((await j.db.prepare("SELECT COUNT(*) n FROM work_usage").first()).n, 1);
  const off = await job(t, "document", { ai: false });
  await off.post(off.path + "/assist", { ...data, revision: 1 }, 503);
});

test("the workspace reuses copy rules and cannot publish or waive the evidence gate", async (t) => {
  const { owner, action, show, path, post } = await job(t);
  await action(owner, "plan", { ...plan, items: [{ ...task, role: "owner" }] });
  await action(owner, "task", result);
  await action(owner, "draft", { ...draft, text: "Our new page is fully WCAG 2.2 AA compliant." });
  assert.ok((await show()).findings.some((f) => f.severity === "block"));
  await action(owner, "submit", {}, 409);
  await action(owner, "draft", { ...draft, sources: "" });
  await action(owner, "submit", {}, 409);
  await action(owner, "publish", {}, 400);
  await action(owner, "submit", { approved: true }, 400);
  await post(path + "/send", {}, 404);
});

test("the practice deployment cannot create a client preview job", async (t) => {
  const j = await job(t, null);
  await j.post("/api/jobs", { space: j.space, request: { ...brief, kind: "pilot" } }, 403);
  const client = await j.grant("client");
  await j.action(client, "request", { ...brief, kind: "pilot" }, 403);
  assert.equal((await j.show(client)).pilotAvailable, false);
});

test("a pinned rehearsal rejects an unrelated preview and replacement evidence requires a fresh check", async (t) => {
  const j = await job(t, "signup", { practiceBuild: "approved-build" });
  await j.action(j.owner, "plan", plan);
  const { ticket } = await j.show();
  await j.action(j.owner, "release", { release: "other-build" }, 409);
  await j.action(j.owner, "release", { release: "approved-build" });
  assert.equal((await j.show()).ticket, ticket);
  await j.action(j.owner, "new-check", { note: "The earlier practice window ended." });
  const now = await j.show();
  assert.notEqual(now.ticket, ticket);
  assert.equal(now.release, "approved-build");
  assert.equal(now.checkReady, false);
  assert.equal(now.proof, null);
  const worker = await j.grant("maker");
  assert.equal((await j.show(worker)).ticket, undefined);
  await j.action(worker, "new-check", note, 403);
});

const dedicated = "LN-" + "2".repeat(32);
const planDigest = "a".repeat(64);
const readiness = {
  planDigest,
  owner: "site-owner",
  incidentOwner: "duty-lead",
  safetyRef: "stop-1",
  erasureRef: "erase-1",
  clearance: true,
  isolation: true,
  cleanup: true,
};

test("another company, plan or release cannot be used as pilot evidence", async (t) => {
  const j = await job(t, "pilot", { pilotCompany: dedicated });
  await j.post("/api/spaces", company, 403);
  const another = "LN-" + "b".repeat(32);
  await j.db
    .prepare("INSERT INTO work_spaces VALUES(?,?,?,?,1,?)")
    .bind(another, company.name, company.template, company.goal, Date.now())
    .run();
  await j.post("/api/jobs", { space: another, request: { ...brief, kind: "pilot" } }, 403);
  await j.post("/api/jobs", { space: j.space, request: brief }, 403);
  await j.action(j.owner, "plan", plan);
  await j.action(j.owner, "release", { release: "version-a" }, 400);
  await j.action(j.owner, "release", { release: "version-a", planDigest });
  const { ticket } = await j.show();
  await j.delivery("operator", ticket, "propose", 0, {
    task: j.id,
    kind: "newsletter",
    path: "/landing",
    form: "newsletter",
    labels: ["Email"],
    button: "Subscribe",
    confirmation: "Subscribed",
    reviewer: "review-1",
    maxRuns: 1,
    retainDays: 1,
  });
  await j.delivery("operator", ticket, "authorize", 1, {
    release: "version-b",
    permission: "permit-check",
    minutes: 10,
    sandboxConfirmed: true,
    readiness: { ...readiness, planDigest: "f".repeat(64) },
  });
  assert.equal((await j.show()).proof, null);
  await j.action(j.owner, "new-check", note, 400);
  assert.equal((await j.show()).checkReady, false);
});

for (const pilot of [false, true])
  test(
    (pilot ? "isolated pilot" : "rehearsal") +
      " requires the matching release, two receipts and a separate review. Withdrawal blocks handover",
    async (t) => {
      const j = await job(t, pilot ? "pilot" : "signup", pilot ? { pilotCompany: dedicated } : undefined);
      const { grant, show, owner, action, path, call, delivery } = j;
      const client = await grant("client"),
        reviewer = await grant("reviewer");
      await action(owner, "plan", { ...plan, items: [{ ...task, role: "owner" }] });
      await action(owner, "task", result);
      await action(owner, "draft", draft);
      await action(owner, "submit", {}, 409);
      const release = "build-101";
      const approval = pilot ? { planDigest } : {};
      await action(owner, "release", { release, ...approval });
      const { ticket } = await show();
      const send = (role, action, revision, data) => delivery(role, ticket, action, revision, data);
      await send("operator", "propose", 0, {
        task: j.id,
        kind: "newsletter",
        path: "/landing",
        form: "newsletter",
        labels: ["Email"],
        button: "Subscribe",
        confirmation: "Subscribed",
        reviewer: "review-1",
        maxRuns: 1,
        retainDays: 1,
      });
      if (!pilot) assert.equal((await show()).proof.status, "proposed");
      await send("operator", "authorize", 1, {
        release,
        permission: "permit-check",
        minutes: 10,
        sandboxConfirmed: true,
        ...(pilot ? { readiness } : {}),
      });
      assert.equal((await show()).proof.status, "authorized");
      const { current } = await send("operator");
      const run = current.run.id;
      const { probes } = await send("browser", "claim", 2, { run });
      let revision = 3;
      for (const p of probes)
        await send("browser", "arm", revision++, { run, release, width: p.width, trace: p.trace });
      const entries = new Map();
      if (pilot) for (const p of probes) entries.set(p.trace, await j.addRecord(p.trace, release));
      const reports = probes.map(({ trace, width }) => ({
        trace,
        width,
        signal: "confirmed",
        release,
        labelIndex: 0,
        elapsedMs: 3100,
        stableMs: 2500,
        displayWidths: [340, 768, 1440],
        fingerprint: digest([
          "1.2.0",
          release,
          width,
          "newsletter",
          "Email",
          "Subscribe",
          "Subscribed",
          "/_lazynext/submit/newsletter",
          2500,
          [340, 768, 1440],
        ]),
      }));
      await wait(2530);
      await send("browser", "browser", revision++, {
        run,
        tool: { runner: "1.2.0", browser: "Chromium-151.0" },
        probes: reports,
      });
      await action(owner, "submit", {}, 409);
      await wait(pilot ? 5100 : 1050);
      if (pilot) {
        await assert.rejects(send("receiver", "receipts", revision, { run, policy: "pair/1", probes: [] }),
          /Update the observer/);
        assert.notEqual((await show()).proof.status, "verified");
      }
      await send("receiver", "receipts", revision++, {
        policy: pilot ? "pair/2" : "pair/1",
        run,
        probes: probes.map((p, i) => ({
          width: p.width,
          trace: p.trace,
          available: true,
          matches: 1,
          other: 0,
          ...(pilot ? { mapping: entries.get(p.trace).mapping } : {}),
          digest: pilot ? digest(["pair/2", p.trace, [[entries.get(p.trace).id, "test-list", release,
            entries.get(p.trace).created, entries.get(p.trace).expires, entries.get(p.trace).mapping]]]) :
            (i ? "b" : "a").repeat(64),
        })),
      });
      assert.equal((await show()).proof.status, "verified");
      await action(owner, "submit", {}, 409);
      if (pilot)
        await assert.rejects(
          send("reviewer", "accept", revision, { run, reviewer: "review-1", reference: "witness-check" }),
        );
      await send("reviewer", "accept", revision++, {
        run,
        reviewer: "review-1",
        reference: "witness-check",
        ...(pilot ? { visualReview: true } : {}),
      });
      if (pilot) {
        assert.equal((await show()).checkReady, false);
        const receipt = await send("operator", "cost", revision++, { run, humanMinutes: 10, directCents: 5 });
        assert.equal((await show()).checkReady, false);
        const review = {
          format: "workspace-review/1",
          required: 1,
          project: j.id,
          planDigest,
          release,
          asOf: Date.now(),
          validUntil: Date.now() + 60000,
          heads: [[ticket, receipt.digest]],
        };
        await j.configure({ ...review, required: 2, heads: [...review.heads, ["missing", "b".repeat(64)]] });
        assert.equal((await show()).checkReady, false);
        await j.configure({ ...review, validUntil: review.asOf });
        assert.equal((await show()).checkReady, false);
        const plan = { format: "inbox-plan/2", project: j.id, planDigest, tickets: [ticket], release,
          allowRepeatedReads: true, recheckRef: "fixture-rechecks",
          space: "test-space", destination: "test-list", validFrom: review.asOf - 300000,
          expiresAt: review.asOf + 300000 };
        for (const [reader, pinned] of [
          ["absent", plan], ["wrong-company", plan], ["wrong-list", plan], ["ready", undefined],
          ["ready", { ...plan, format: "inbox-plan/1" }], ["ready", { ...plan, allowRepeatedReads: false }],
          ["ready", { ...plan, recheckRef: "different-approval" }], ["ready", { ...plan, recheckRef: undefined }],
          ["ready", { ...plan, tickets: [ticket, "lost"] }], ["ready", { ...plan, planDigest: "b".repeat(64) }],
          ["ready", { ...plan, validFrom: review.asOf }], ["ready", { ...plan, expiresAt: review.asOf }],
        ]) {
          await j.configure(review, undefined, undefined, reader, pinned);
          const held = await show();
          assert.equal(held.checkReady, false);
          assert.equal(held.proof.setCheck.state, "unavailable");
          await action(owner, "submit", {}, 409);
        }
        await j.configure(review, undefined, undefined, "ready", plan);
      }
      assert.equal((await show()).checkReady, true);
      await action(owner, "submit");
      await action(reviewer, "approve", note);
      await action(owner, "share");
      const delivered = (await get(call(path + "/handover", client))).handover;
      assert.equal(delivered.check.mode, pilot ? "pilot" : "practice");
      assert.deepEqual(
        delivered.check.checks.map((i) => i.result),
        ["pass", "pass"],
      );
      assert.doesNotMatch(JSON.stringify(delivered), /permit-check|witness-check|trace|review-1|fixture-rechecks|recheckRef|allowRepeatedReads/);
      if (pilot) {
        assert.equal(delivered.check.checkedTogether, 2);
        assert.ok(!JSON.stringify(delivered).includes(probes[0].trace));
        await j.addRecord(probes[1].trace, release, "late-duplicate");
        await get(call(path + "/handover", client), 409);
        await action(client, "accept", note, 409);
        assert.equal((await show()).proof.setCheck.state, "duplicate");
        assert.equal((await show(client)).handover, null);
      }
      await send("operator", "revoke", revision++, { reference: "withdrawn" });
      await get(call(path + "/handover", client), 409);
      await action(client, "accept", note, 409);
      assert.equal((await show(client)).blocked, true);
      assert.equal((await show(client)).handover, null);
      await action(owner, "reopen", note);
      if (pilot) {
        await action(owner, "release", { release: "build-102", ...approval }, 409);
        await action(owner, "release", { release: "build-102", planDigest: "b".repeat(64) });
        assert.equal((await show()).ticket, ticket);
      } else {
        await action(owner, "release", { release: "build-102" });
        assert.notEqual((await show()).ticket, ticket);
      }
      await action(owner, "submit", {}, 409);
    },
  );

test("a closed workspace denies even previously issued links and active guests while preserving the owner's records", async (t) => {
  const j = await job(t);
  const old = await j.grant("client");
  const code = (await j.action(j.owner, "invite", { role: "reviewer" })).pass;
  const before = await j.show();
  for (const state of ["prepare", "typo", ""]) {
    await j.configure(null, state);
    assert.deepEqual(await get(j.call("/api/availability")), { mode: "prepare" });
    await get(j.call("/api/home", old), 403);
    await j.show(old, 403);
    await get(j.call("/api/join", null, { code }), 403);
    await j.action(j.owner, "invite", { role: "maker" }, 403);
    await j.action(j.owner, "submit", {}, 403);
    await j.action(j.owner, "share", {}, 403);
    await j.post("/api/jobs", { space: j.space, request: null }, 403);
    await j.post("/api/jobs", { space: j.space, request: { ...brief, kind: "pilot" } }, 403);
    assert.equal((await j.show()).revision, before.revision);
  }
  await j.action(j.owner, "revoke", { role: "client" });
  await j.action(j.owner, "revoke", { role: "reviewer" });
  assert.equal((await j.show()).seats.length, 0);
  assert.equal((await j.show()).audience, "practice");
});

test("accidental addresses, links and access details are rejected before saving or spending model quota", async (t) => {
  const j = await job(t, "document", { mode: "prepare" });
  for (const input of [
    "guest@example.invalid",
    "https://example.invalid/private",
    "api_key=example-value",
    "x".repeat(10) + " " + "f".repeat(64),
  ]) {
    const text = "Use the private reference " + input;
    const error = await j.post("/api/jobs", { space: j.space, request: { ...brief, request: text } }, 400);
    assert.equal(error.error.includes(input), false);
    await j.post(j.path + "/assist", { mode: "plan", text, confirm: true, revision: j.revision() }, 400);
  }
  const data = await get(j.call("/api/home", j.owner));
  assert.equal(data.jobs.length, 1);
  assert.equal(data.ai.used, 0);
});

test("only a time-limited dedicated agency can invite, using confirmed, distinct and stable role references", async (t) => {
  const until = Date.now() + 45000;
  const j = await job(t, null, { pilotCompany: dedicated, accessUntil: until });
  const { owner, action, show, call } = j;
  const invite = (data, status = 400) => action(owner, "invite", data, status);
  await invite({ role: "client" });
  await invite({ role: "client", verified: false, recipient: "case-01" });
  await invite({ role: "client", verified: true, recipient: "user@example.invalid" });
  const client = await j.grant("client");
  await invite({ role: "reviewer", verified: true, recipient: "Test-CLIENT" }, 409);
  await invite({ role: "client", verified: true, recipient: "case-02" }, 409);
  const reviewer = await j.grant("reviewer");
  await action(client, "request", brief, 403);
  await action(client, "request", { ...brief, kind: "pilot" });
  const v = await show();
  assert.equal(v.audience, "agency");
  assert.equal(v.seats.length, 2);
  assert.ok(v.seats.every((s) => s.expires <= until));
  assert.equal((await show(reviewer)).participants, undefined);
  assert.equal((await show(client)).participants, undefined);
  assert.equal((await get(call("/api/home", owner))).ai.enabled, false);
  await action(owner, "revoke", { role: "client" });
  await invite({ role: "maker", verified: true, recipient: "test-client" }, 409);
  await show(client, 401);
});

test("agency setup stays closed with an invalid time window or a rehearsal binding", async (t) => {
  for (const settings of [
    { accessUntil: Date.now() - 1 },
    { accessFrom: Date.now() + 60000 },
    { accessUntil: Date.now() + 31 * 86400000 },
    { practiceBuild: "build-101" },
    { permission: false },
    { recheckRef: null },
    { recheckRef: "fixture-Agreement" },
    { recheckRef: "fixture-clearance" },
    { recheckRef: "bad reference" },
    { controlCompany: "LN-" + "b".repeat(32) },
  ]) {
    const w = await instance(t, { pilotCompany: dedicated, ...settings });
    assert.deepEqual(await get(w.call("/api/availability")), { mode: "prepare" });
    await get(w.call("/api/join", null, { code: "f".repeat(64) }), 403);
  }
});

test("an expired agency can be reconciled but cannot take new work or allow an old session to continue", async (t) => {
  const j = await job(t, "pilot", { pilotCompany: dedicated });
  const member = await j.grant("client");
  const { pass } = await j.action(j.owner, "invite", {
    role: "reviewer",
    recipient: "review-2",
    verified: true,
  });
  assert.equal((await j.show(member)).audience, "agency");
  await j.configure(null, "agency", Date.now() - 100);
  await j.show(member, 403);
  await get(j.call("/api/join", null, { code: pass }), 403);
  const home = await get(j.call("/api/home", j.owner));
  assert.equal(home.account.archived, true);
  assert.equal(home.account.mode, "prepare");
  assert.equal(home.jobs.length, 1);
  await j.post("/api/jobs", { space: j.space, request: { ...brief, kind: "pilot" } }, 403);
  await j.action(j.owner, "plan", plan, 403);
  await j.action(j.owner, "invite", { role: "client", recipient: "test-client", verified: true }, 403);
  await j.action(j.owner, "revoke", { role: "client" });
  await j.action(j.owner, "cancel", note);
  assert.equal((await j.show()).seats.length, 0);
  const { archive } = await get(j.call(j.path + "/archive", j.owner));
  assert.equal(archive.job.stage, "cancelled");
  await j.action(j.owner, "erase", { confirm: j.id });
  await j.show(j.owner, 404);
});

test("a controller without permission cannot authorize a real preview", async (t) => {
  const w = await instance(t, { pilotCompany: dedicated, permission: false });
  await assert.rejects(w.delivery("operator", "example", "propose", 0, {}), /403.*window is closed/);
});

test("permission cannot outlast an agency's end time", async (t) => {
  const w = await instance(t, { pilotCompany: dedicated, accessUntil: Date.now() + 360000 });
  await w.delivery("operator", "example", "propose", 0, {
    task: "Example",
    kind: "newsletter",
    path: "/landing",
    form: "newsletter",
    labels: ["Email"],
    button: "Subscribe",
    confirmation: "Subscribed",
    reviewer: "review-1",
    maxRuns: 1,
    retainDays: 1,
  });
  await assert.rejects(
    w.delivery("operator", "example", "authorize", 1, {
      release: "build-101",
      permission: "fresh-authorization",
      minutes: 10,
      sandboxConfirmed: true,
      readiness,
    }),
    /403.*shorter time/,
  );
});

test("blank tools require an authenticated preparation owner and never include workspace data", async (t) => {
  const w = await instance(t, {mode:"prepare"});
  const cookie = await w.login();
  for (const tool of ["decisions","monthly","observer"]) {
    const path = "/api/tools/" + tool;
    await get(w.call("/" + tool + ".txt",cookie),404);
    await get(w.call(path),401);
    await get(w.call(path,cookie,undefined,{"sec-fetch-site":"cross-site"}),403);
    await get(w.call(path,cookie,{}),404);
    const result = await w.call(path,cookie);
    assert.equal(result.status,200);
    assert.match(result.headers.get("cache-control"),/no-store/);
    assert.equal(result.headers.get("content-type"),"application/octet-stream");
    assert.equal(result.headers.get("content-disposition"),'attachment; filename="Lazynext-'+tool+'.html"');
    const blank = await result.text();
    assert.ok(blank.includes("connect-src 'none'"));
    assert.ok(!blank.includes(cookie) && !blank.includes(company.name));
    assert.doesNotMatch(blank,/(?:src|href)="https?:|\bfetch\(/);
  }
  await get(w.call("/api/tools/unknown",cookie),404);
  const open = await job(t);
  await get(open.call("/api/tools/decisions",open.owner),403);
  const client = await open.grant("client");
  await get(open.call("/api/tools/monthly",client),403);
});

test("studio shares the atomic draft allowance with the workspace without opening a job or a public route", async t => {
  const w = await instance(t, {mode:"prepare"});
  const input = {mode:"write",confirm:true,text:"Draft a short example for a pretend workshop."};
  const initial = await w.studio(null);
  assert.equal(initial.enabled,true);
  assert.equal(initial.used,0);
  assert.equal((await w.studio({...input,confirm:false})).refused,400);
  assert.equal((await w.studio({...input,action:"publish"})).refused,400);
  assert.equal((await w.studio({...input,mode:"send"})).refused,400);
  assert.equal((await w.studio(null)).used,0);
  const one = await w.studio(input);
  assert.equal(one.used,1);
  assert.ok(one.answer.endsWith(input.text));
  const bad = await w.studio({...input,text:"Please simulate outage now."});
  assert.ok(bad.error && bad.used === 2);
  const attempts = await Promise.all(Array.from({length:12},(_,i)=>w.studio({...input,mode:["plan","translate","research","code","reply"][i%5]})));
  assert.equal(attempts.filter(x=>x.answer).length,8);
  assert.equal(attempts.filter(x=>x.refused===429).length,4);
  const owner = await w.login();
  assert.equal((await get(w.call("/api/home",owner))).ai.used,10);
  assert.equal((await w.call("/api/studio",owner,input)).status,404);
  assert.equal((await w.db.prepare("SELECT COUNT(*) n FROM work_projects").first()).n,0);
  const disabled = await instance(t,{mode:"prepare",ai:false});
  assert.equal((await disabled.studio(input)).refused,403);
  assert.equal((await disabled.studio(null)).used,0);
});

test("an owner can export one complete preparation company without sessions or partial data", async t => {
  const w = await instance(t, {mode:"prepare"});
  const owner=await w.login();
  const makeCompany=async name=>(await get(w.call("/api/spaces",owner,{...company,name}),201)).id;
  const space=await makeCompany("Paper Lab"), other=await makeCompany("Different Space");
  const create=async(space,title)=>(await get(w.call("/api/jobs",owner,{space,request:{...brief,title}}),201)).id;
  const id=await create(space,"First paper");
  await create(other,"Other example");
  const path="/api/spaces/"+space+"/archive";
  await get(w.call(path),401);
  const data=await get(w.call(path,owner));
  assert.equal(data.archive.format,"lazynext-company/1");
  assert.equal(data.checksum,digest(data.archive));
  assert.deepEqual(data.archive.records.map(r=>r.id),[id]);
  assert.equal(data.archive.space.name,"Paper Lab");
  assert.doesNotMatch(JSON.stringify(data),/Other example|participants|ticket|token_hash/);
  await w.db.prepare("UPDATE work_projects SET checksum=? WHERE id=?").bind("0".repeat(64),id).run();
  await get(w.call(path,owner),409);
  const inactive=await instance(t);
  await get(inactive.call(path,await inactive.login()),403);
});

test("a private company brief distinguishes completed tasks from the current plan after redo",async t=>{
  const j=await job(t,"document",{mode:"prepare"});
  const path="/api/spaces/"+j.space+"/today";
  await get(j.call(path),401);
  await j.action(j.owner,"plan",{...plan,items:[{...task,role:"owner"}]});
  await j.action(j.owner,"task",result);
  const first=await get(j.call(path,j.owner));
  assert.deepEqual([first.completed,first.done,first.pending,first.minutes,first.cents],[1,1,0,15,25]);
  assert.equal(first.recent[0].task,task.label);
  assert.equal(first.open[0].available,25);
  assert.equal(first.open[0].time,15);
  await j.action(j.owner,"redo",{index:0,reason:"Please check the newer drawing."});
  const next=await get(j.call(path,j.owner));
  assert.deepEqual([next.done,next.pending,next.completed],[0,1,1]);
  assert.equal(next.open[0].next,task.label);
  const copy=await get(j.call("/api/spaces/"+j.space+"/archive",j.owner));
  assert.doesNotMatch(JSON.stringify(copy),/"(?:author|ticket|actor|by|digest|proof|participants)"/);
  assert.equal(copy.checksum,digest(copy.archive));
  await j.db.prepare("UPDATE work_projects SET checksum=? WHERE id=?").bind("b".repeat(64),j.id).run();
  await get(j.call(path,j.owner),409);
});
