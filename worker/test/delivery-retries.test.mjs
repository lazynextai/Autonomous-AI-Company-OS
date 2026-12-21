import test from "node:test";
import assert from "node:assert/strict";
import { inbox } from "../scripts/pilot-runtime.mjs";
import { readTestList } from "../src/delivery/test-list.ts";
import { reconcile, singleReceipt } from "../src/delivery/release-set.ts";

const tag = i => i.toString(16).padStart(32, "0");
const sample = (i, overrides = {}) => ({
  id: "item-" + i, trace: tag(i), savedAlias: tag(i), release: "build-32", destination: "qa-list", ...overrides,
});
async function kit(t) {
  const sink = await inbox();
  t.after(sink.close);
  const put = row => sink.request("writer", "records", row).then(r => r.status);
  const erase = trace => sink.request("eraser", "receipts/" + trace, undefined, {
    method: "DELETE", headers: {
      authorization: "Bearer " + sink.bindings.TEST_INBOX_ERASE_TOKEN,
      "x-confirm-trace": trace,
    },
  }).then(r => r.json());
  const probes = async (traces, legacy = false) => {
    const res = await sink.request("reader", "observations", legacy ? { traces } : { traces, policy: "pair/2" });
    assert.equal(res.status, 200);
    return (await res.json()).probes;
  };
  const warnings = async () => (await sink.db.prepare("SELECT * FROM test_retry_conflicts ORDER BY trace").all()).results;
  return { ...sink, put, erase, probes, warnings };
}

const disputed = trace => ({ trace, complete: false, events: [], retryConflict: true });

test("rejected list or release changes invalidate both reader policies without altering the accepted row", async t => {
  const s = await kit(t);
  for (const [i, patch] of [{ destination: "unexpected" }, { release: "other-build" }].entries()) {
    const data = sample(i);
    assert.equal(await s.put(data), 200);
    const first = () => s.db.prepare("SELECT * FROM test_records WHERE trace=?").bind(data.trace).first();
    const before = await first();
    assert.equal(await s.put({ ...data, ...patch }), 409);
    assert.equal(await s.put(data), 200);
    assert.deepEqual(await first(), before);
    for (const legacy of [false, true]) {
      const packet = await s.probes([data.trace, tag(50)], legacy);
      assert.deepEqual(packet[0], disputed(data.trace));
      assert.deepEqual(packet[1], { trace: tag(50), complete: true, events: [] });
    }
    assert.deepEqual((await s.warnings()).find(row => row.trace === data.trace),
      { trace: data.trace, expires_at: before.expires_at });
  }
});

test("the losing signup is held before and after getting its own number, even across forms", async t => {
  const s = await kit(t);
  const original = sample(1), next = sample(2);
  assert.equal(await s.put(original), 200);
  assert.equal(await s.put({ ...next, id: original.id }), 409);
  const warnings = await s.warnings();
  assert.equal(warnings.length, 2);
  assert.deepEqual(await s.probes([tag(2),tag(1)]),[disputed(tag(2)),disputed(tag(1))]);
  assert.equal(await s.put(next), 200);
  for (const row of [original, next]) {
    assert.equal(await s.put(row), 200);
    assert.equal(await s.put({ ...row, destination: "changed" }), 409);
    const results = await s.probes([row.trace, tag(9)]);
    assert.deepEqual(results[0], disputed(row.trace));
    assert.ok(!JSON.stringify(results).includes(row === original ? next.trace : original.trace));
  }
  assert.deepEqual(await s.warnings(), warnings, "repeats cannot move the expiry");
  for (let i = 3; i <= 8; i++) assert.equal(await s.put(sample(i)), 200);
  for (const n of [2,4,6]) {
    const traces = Array.from({ length: n }, (_, i) => tag(i + 3));
    const at = Date.now();
    const good = await readTestList(s.db, traces, at, 7);
    assert.equal(good.complete, true);
    assert.equal(good.records.length, n);
    assert.equal(good.conflicts.size, 0);
    const attempts = await Promise.all(good.records.map(async row => ({
      trace: row.trace, digest: await singleReceipt(row), armedAt: row.created, observedAt: at,
    })));
    assert.equal(await reconcile({ release: next.release, destination: next.destination,
      attempts, asOf: at, validUntil: at + 1000 }, good.records, good.complete, at), "aligned");
    traces[n - 1] = tag(2);
    const bad = await readTestList(s.db, traces, at, 7);
    assert.equal(bad.complete, true);
    assert.deepEqual([...bad.conflicts], [tag(2)]);
  }
});

test("erasure removes only its own warning, cannot poison a fresh signup and cannot extend retention", async t => {
  const s = await kit(t);
  const a = sample(1), b = sample(2), c = sample(3);
  assert.equal(await s.put(a), 200);
  assert.equal(await s.put({ ...b, id:a.id }), 409);
  const cleared = await s.erase(b.trace);
  assert.equal(cleared.deleted,0);
  assert.equal(cleared.remaining,0);
  assert.equal((await s.erase(b.trace)).retryBlockedUntil, cleared.retryBlockedUntil);
  assert.equal(await s.put(c), 200);
  assert.equal(await s.put({ ...b, id:c.id }), 410);
  assert.deepEqual((await s.warnings()).map(x => x.trace),[a.trace]);
  assert.equal((await s.erase(a.trace)).remaining,0);
  assert.deepEqual(await s.warnings(),[]);
  assert.equal(await s.put({ ...c, release:"other" }),409);
  await s.db.prepare("UPDATE test_retry_conflicts SET expires_at=1").run();
  await s.db.prepare("UPDATE test_records SET expires_at=1").run();
  await (await s.mf.getWorker()).scheduled();
  assert.deepEqual(await s.warnings(),[]);
});

test("concurrent retries hold both claimants, exact replays and cleanup are isolated", async t => {
  const s = await kit(t);
  for (let i=1; i<=8; i++) {
    const a = sample(i * 2), b = sample(i * 2 + 1, { id:a.id });
    const statuses = await Promise.all([s.put(a), s.put(b)]);
    assert.deepEqual(statuses.sort(), [200,409]);
    assert.deepEqual(await s.probes([a.trace,b.trace]), [disputed(a.trace),disputed(b.trace)]);
    const [cleared] = await Promise.all([s.erase(a.trace), s.put(a), s.put(b), s.put(b)]);
    assert.equal(cleared.remaining,0);
    assert.equal(await s.put(a),410);
    assert.ok(!(await s.warnings()).some(v => v.trace === a.trace));
    await s.erase(b.trace);
    assert.deepEqual(await s.warnings(),[]);
  }
});

test("the writer fails closed if the warning table is missing, and never leaves a half-write", async t => {
  const s = await kit(t);
  await s.db.prepare("DROP TABLE test_retry_conflicts").run();
  assert.equal(await s.put(sample(1)),503);
  const res = await s.request("reader","observations",{traces:[tag(1),tag(2)]});
  assert.equal(res.status,503);
  assert.equal((await s.db.prepare("SELECT COUNT(*) AS n FROM test_records").first()).n,0);
});

test("a failure after insert rolls the entire batch back", async t => {
  const s = await kit(t);
  await s.db.prepare("DROP TABLE test_retry_conflicts").run();
  await s.db.prepare("CREATE TABLE test_retry_conflicts(expires_at INTEGER)").run();
  assert.equal(await s.put(sample(7)),503);
  assert.equal((await s.db.prepare("SELECT COUNT(*) AS n FROM test_records").first()).n,0);
});

test("a compact practice response never drops address evidence to produce a pass", async t => {
  const s = await kit(t);
  const good = sample(1), other = sample(2);
  const { savedAlias, ...older } = other;
  assert.equal(await s.put(good),200);
  assert.equal(await s.put(older),200);
  const keys = [good.trace,other.trace];
  const first = await s.probes(keys,true);
  assert.equal(first[0].complete,true);
  assert.equal(first[0].events.length,1);
  assert.deepEqual(first[1],{trace:other.trace,complete:false,events:[]});
  assert.equal(await s.put({...good,savedAlias}),409);
  assert.equal(await s.put(other),409);
  assert.deepEqual(await s.probes(keys,true),keys.map(trace=>({trace,complete:false,events:[]})));
  const rich = await s.probes(keys,false);
  assert.deepEqual(rich.map(row=>row.events[0].mapping),["different","unverified"]);
});

test("upgrading a two-table inbox never promotes old rows or changes their expiry", async t => {
  const s = await kit(t);
  const {readFile} = await import("node:fs/promises");
  // Empty in-memory local fixture only. Recreate an existing v2 layout.
  await s.db.prepare("DROP TABLE test_retry_conflicts").run();
  await s.db.prepare("ALTER TABLE test_records DROP COLUMN recipient_check").run();
  const now = Date.now();
  const entry = sample(3);
  await s.db.prepare("INSERT INTO test_records(event_id,trace,destination,release,created_at,expires_at) VALUES(?,?,?,?,?,?)")
    .bind(entry.id,entry.trace,entry.destination,entry.release,now,now+86400000).run();
  const read = () => s.db.prepare("SELECT * FROM test_records WHERE trace=?").bind(entry.trace).first();
  const old = await read();
  for (const file of ["003_recipient_check.sql","004_retry_conflicts.sql","004_retry_conflicts.sql"]) {
    const sql = await readFile(new URL("../../db/inbox/"+file,import.meta.url),"utf8");
    for (const statement of sql.replace(/^--.*$/gm,"").split(";").map(v=>v.trim()).filter(Boolean))
      await s.db.prepare(statement).run();
  }
  assert.deepEqual(await read(),{...old,recipient_check:"unverified"});
  assert.equal(await s.put(entry),409);
  assert.deepEqual(await read(),{...old,recipient_check:"unverified"});
  assert.equal((await s.probes([entry.trace,tag(4)],true))[0].complete,false);
  assert.equal(await s.put(sample(4)),200);
  assert.equal((await s.probes([entry.trace,tag(4)]))[1].events[0].mapping,"matched");
  assert.equal((await s.erase(entry.trace)).remaining,0);
});

test("a very large duplicate stream cannot be truncated into an approval", async t => {
  const s = await kit(t);
  const a = sample(1), b = sample(2);
  const now = Date.now();
  assert.equal(await s.put(a),200);
  assert.equal(await s.put(b),200);
  await s.db.prepare(`WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM numbers WHERE n < 1600)
    INSERT INTO test_records(event_id,trace,destination,release,created_at,expires_at,recipient_check)
    SELECT 'row-'||n,?,?,?,?,?,'matched' FROM numbers`).bind(a.trace,a.destination,a.release,now,now+86400000).run();
  const result = await readTestList(s.db,[a.trace,b.trace],Date.now(),7);
  assert.equal(result.complete,false);
  assert.equal(result.records.length,7);
  const pair = await s.probes([a.trace,b.trace]);
  assert.deepEqual(pair,[a,b].map(({trace})=>({trace,complete:false,events:[]})));
});
