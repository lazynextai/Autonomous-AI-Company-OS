/**
 * Destructive operations below are confined to fresh Miniflare databases. The
 * child does not read credentials or a cloud configuration. It never starts a browser.
 */
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { pilot } from "./pilot-runtime.mjs";

const spec = {
  kind: "newsletter",
  path: "/landing",
  form: "newsletter",
  labels: ["Email"],
  button: "Subscribe",
  confirmation: "Subscribed",
  reviewer: "review-1",
  maxRuns: 2,
  retainDays: 1,
};
const cmd = (action, revision, data) => ({ action, revision, operation: randomUUID(), data });
const issue = (i) => "C-" + String(i).padStart(3, "0");
const make = (p, i) =>
  p.request("operator", "tickets/" + issue(i), cmd("propose", 0, { ...spec, task: issue(i) }));
const ms = (x) => Math.round(100 * x) / 100;
const measure = (xs, total) => {
  const sorted = xs.slice().sort((a, b) => a - b);
  const n = sorted.length;
  return {
    requests: n,
    total_ms: ms(total),
    median_ms: ms((sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2),
    p95_ms: ms(sorted[Math.ceil(n * 0.95) - 1]),
    requests_per_second: ms((n * 1000) / total),
  };
};
async function proposals(service, count, burst) {
  const elapsed = [];
  const started = performance.now();
  for (let start = 0; start < count; start += burst) {
    await Promise.all(
      Array.from({ length: Math.min(burst, count - start) }, async (_, i) => {
        const t = performance.now();
        const response = await make(service, start + i);
        assert.equal(response.status, 200);
        await response.json();
        elapsed.push(performance.now() - t);
      }),
    );
  }
  return measure(elapsed, performance.now() - started);
}
const report = {
  environment: "Loopback Miniflare and disposable databases. Synthetic proposals, no external services.",
  limit:
    "Local request completion times include initial requests. They exclude process startup, browsers and destinations. No hosted throughput or availability claim.",
};
const a = await pilot();
const b = await pilot({ DELIVERY_SPACE: "agency-b" });
try {
  report.sequential_creation = await proposals(b, 30, 1);
  report.creation_bursts_of_15 = await proposals(a, 120, 15);
  const existingB = await (await b.request("operator", "export/" + issue(0))).json();
  assert.equal(existingB.events.length, 1);
  assert.equal(
    (
      await b.request("operator", "board", undefined, {
        headers: { authorization: "Bearer " + a.bindings.DELIVERY_OPERATOR_TOKEN },
      })
    ).status,
    401,
  );
  let cursor = "";
  const ids = [];
  const pages = [];
  do {
    const page = await (await a.request("operator", "board" + (cursor ? "?after=" + cursor : ""))).json();
    ids.push(...page.items.map((i) => i.id));
    pages.push(page.items.length);
    cursor = page.next;
  } while (cursor);
  assert.deepEqual(
    ids,
    Array.from({ length: 120 }, (_, i) => issue(i)),
  );
  assert.deepEqual(pages, [50, 50, 20]);
  report.page_sizes = pages;
  const grant = { permission: "ok-1", release: "pre-1", minutes: 10, sandboxConfirmed: true };
  await Promise.all(
    ids.slice(0, 15).map(async (id) => {
      const res = await a.request("operator", "tickets/" + id, cmd("authorize", 1, grant));
      assert.equal(res.status, 200);
    }),
  );
  const race = performance.now();
  const attempts = await Promise.all(
    ids.slice(0, 15).map(async (id) => {
      const job = await (await a.request("browser", "jobs/" + id)).json();
      const claim = cmd("claim", 2, { run: job.run });
      const r = await a.request("browser", "tickets/" + id, claim);
      await r.text();
      return { id, claim, status: r.status };
    }),
  );
  report.concurrent_claims = {
    total_ms: ms(performance.now() - race),
    requested: attempts.length,
    granted: attempts.filter((x) => x.status === 200).length,
  };
  assert.equal(report.concurrent_claims.granted, 1);
  assert.equal(attempts.filter((x) => x.status === 409).length, 14);
  const { id: old, claim } = attempts.find((x) => x.status === 200);
  // Losing the initial response never grants a replacement submission.
  assert.equal((await a.request("browser", "tickets/" + old, claim)).status, 409);
  assert.equal((await (await a.request("operator", "board")).json()).runs24h, 1);
  report.claim_replay = "refused, original budget charge retained";
  const copy = await (await a.request("operator", "export/" + old)).json();
  // Restore into a fresh, disconnected workbench, validate the chain against
  // the separately held head, then revoke before opening any runner access.
  const backupHead = copy.head;
  const recovered = await pilot(
    {},
    {
      seed: async (db) => {
        for (const e of copy.events) {
          await db
            .prepare(
              "INSERT INTO delivery_events(space,ticket,revision,operation,action,actor,at_ms,retain_until,request_hash,previous_hash,digest,snapshot) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            )
            .bind(
              e.space,
              e.ticket,
              e.revision,
              e.operation,
              e.action,
              e.actor,
              e.at_ms,
              e.retain_until,
              e.request_hash,
              e.previous_hash,
              e.digest,
              e.snapshot,
            )
            .run();
        }
      },
    },
  );
  try {
    const check = await (await recovered.request("operator", "export/" + old)).json();
    assert.equal(backupHead, check.head);
    assert.deepEqual(copy.events, check.events);
    assert.equal(
      (await recovered.request("operator", "tickets/" + old, cmd("revoke", 3, { reference: "recovery" })))
        .status,
      200,
    );
    assert.equal((await recovered.request("browser", "jobs/" + old)).status, 410);
    assert.equal(
      (await recovered.request("operator", "erase/" + old, { revision: 4, confirm: old })).status,
      200,
    );
    assert.equal((await recovered.request("operator", "export/" + old)).status, 404);
    report.recovery = "3 revisions matched, revoked before use, erased in isolated copy";
  } finally {
    await recovered.close();
  }
  assert.equal((await (await b.request("operator", "board")).json()).items.length, 30);
  assert.equal((await (await a.request("operator", "export/" + old)).json()).head, backupHead);
  // Simulate a missed cleanup interval in one client. Expired rows should
  // immediately disappear from reads before a sweep actually removes them.
  await a.db
    .prepare("UPDATE delivery_events SET retain_until=1 WHERE space=? AND ticket=?")
    .bind("agency-a", issue(0))
    .run();
  assert.equal((await a.request("operator", "export/" + issue(0))).status, 404);
  const stored = () =>
    a.db
      .prepare("SELECT COUNT(*) AS n FROM delivery_events WHERE space=? AND ticket=?")
      .bind("agency-a", issue(0))
      .first();
  assert.ok((await stored()).n > 0);
  await (await a.mf.getWorker()).scheduled();
  assert.equal((await stored()).n, 0);
  assert.equal((await (await a.request("operator", "board")).json()).runs24h, 1);
  const afterSweep = await (await b.request("operator", "export/" + issue(0))).json();
  assert.deepEqual(afterSweep.events, existingB.events);
  report.cleanup =
    "expired evidence hidden before cleanup, swept on next invocation, cost allowance preserved";
  report.separate_workspaces = "other tenant with the same ticket ID unchanged, unrelated token rejected";
  console.log(JSON.stringify(report, null, 2));
} finally {
  await Promise.all([a.close(), b.close()]);
}
