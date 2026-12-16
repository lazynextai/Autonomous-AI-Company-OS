/**
 * Destructive operations below are confined to fresh Miniflare databases. The
 * child does not read credentials or a cloud configuration. It never starts a browser.
 */
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { pilot } from "./pilot-runtime.mjs";

const spec = {
  kind: "newsletter", path: "/landing", form: "newsletter", labels: ["Email"], button: "Subscribe",
  confirmation: "Subscribed", reviewer: "review-1", maxRuns: 2, retainDays: 1,
};
const cmd = (action, revision, data) => ({ action, revision, operation: randomUUID(), data });
const issue = i => "C-" + String(i).padStart(3, "0");
const make = (p, i) => p.request("operator", "tickets/" + issue(i), cmd("propose", 0, { ...spec, task: issue(i) }));
const measure = xs => {
  const sorted = xs.slice().sort((a, b) => a - b);
  return { requests: xs.length, median_ms: Math.round(sorted[Math.floor(xs.length / 2)]),
    p95_ms: Math.round(sorted[Math.ceil(xs.length * .95) - 1]) };
};
const report = { environment: "loopback Miniflare, no network services, synthetic tickets only" };
const a = await pilot();
const b = await pilot({ DELIVERY_SPACE: "agency-b" });
try {
  const elapsed = [];
  for (let start = 0; start < 120; start += 15) {
    await Promise.all(Array.from({ length: 15 }, async (_, i) => {
      const t = performance.now();
      const response = await make(a, start + i);
      assert.equal(response.status, 200);
      await response.json();
      elapsed.push(performance.now() - t);
    }));
  }
  report.creation_bursts_of_15 = measure(elapsed);
  assert.equal((await make(b, 0)).status, 200);
  let cursor = "";
  const ids = [];
  const pages = [];
  do {
    const page = await (await a.request("operator", "board" + (cursor ? "?after=" + cursor : ""))).json();
    ids.push(...page.items.map(i => i.id));
    pages.push(page.items.length);
    cursor = page.next;
  } while (cursor);
  assert.deepEqual(ids, Array.from({ length: 120 }, (_, i) => issue(i)));
  assert.deepEqual(pages, [50, 50, 20]);
  report.page_sizes = pages;
  const grant = { permission: "ok-1", release: "pre-1", minutes: 10, sandboxConfirmed: true };
  await Promise.all(ids.slice(0, 15).map(async id => {
    const res = await a.request("operator", "tickets/" + id, cmd("authorize", 1, grant));
    assert.equal(res.status, 200);
  }));
  const attempts = await Promise.all(ids.slice(0, 15).map(async id => {
    const job = await (await a.request("browser", "jobs/" + id)).json();
    const r = await a.request("browser", "tickets/" + id, cmd("claim", 2, { run: job.run }));
    await r.text();
    return { id, status: r.status };
  }));
  report.concurrent_claims = { requested: attempts.length, granted: attempts.filter(x => x.status === 200).length };
  assert.equal(report.concurrent_claims.granted, 1);
  assert.equal(attempts.filter(x => x.status === 409).length, 14);
  const old = attempts.find(x => x.status === 200).id;
  const copy = await (await a.request("operator", "export/" + old)).json();
  // Restore into a fresh, disconnected workbench, validate the chain against
  // the separately held head, then revoke before opening any runner access.
  const backupHead = copy.head;
  const recovered = await pilot({}, { seed: async db => {
    for (const e of copy.events) {
      await db.prepare("INSERT INTO delivery_events(space,ticket,revision,operation,action,actor,at_ms,retain_until,request_hash,previous_hash,digest,snapshot) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(e.space, e.ticket, e.revision, e.operation, e.action, e.actor, e.at_ms, e.retain_until, e.request_hash, e.previous_hash, e.digest, e.snapshot).run();
    }
  }});
  try {
    const check = await (await recovered.request("operator", "export/" + old)).json();
    assert.equal(backupHead, check.head);
    assert.deepEqual(copy.events, check.events);
    assert.equal((await recovered.request("operator", "tickets/" + old, cmd("revoke", 3, { reference: "recovery" }))).status, 200);
    assert.equal((await recovered.request("browser", "jobs/" + old)).status, 410);
    assert.equal((await recovered.request("operator", "erase/" + old, { revision: 4, confirm: old })).status, 200);
    assert.equal((await recovered.request("operator", "export/" + old)).status, 404);
    report.recovery = "3 revisions matched, revoked before use, erased in isolated copy";
  } finally {
    await recovered.close();
  }
  assert.equal((await (await b.request("operator", "board")).json()).items.length, 1);
  assert.equal((await (await a.request("operator", "export/" + old)).json()).head, backupHead);
  report.separate_workspaces = "source and second client unaffected";
  console.log(JSON.stringify(report, null, 2));
} finally {
  await Promise.all([a.close(), b.close()]);
}
