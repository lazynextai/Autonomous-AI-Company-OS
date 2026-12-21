import assert from "node:assert/strict";
import test from "node:test";
import { inbox, preview } from "../scripts/pilot-runtime.mjs";
import { recipientMatrix } from "../scripts/release-set-matrix.mjs";

const traces = ["1".repeat(32), "2".repeat(32)];
const payload = { policy: "pair/2", traces };
const sample = { id: "saved-1", release: "build-101", destination: "qa-list", trace: traces[0] };
const parse = async response => {assert.equal(response.status, 200);return response.json();};

test("all address arrangements and individual timestamp edits have a known answer", async () => {
  assert.deepEqual(await recipientMatrix(), {
    arrangements: 746, correct: 3, switched: 743, stopped: 743, stoppedByIdsOnly: 0,
    stoppedByDirectComparison: 743, missingEvidenceHeld: 12, timeEditsHeld: 24,
  });
});

test("one terminal list records only the comparison, rejects non-test data and keeps conflicting retries visible", async t => {
  const s = await inbox(); t.after(s.close);
  const save = v => s.request("writer", "records", {...sample, ...v});
  const read = async () => (await parse(await s.request("reader", "observations", payload))).probes[0].events[0];
  for (const savedAlias of [null, {}, [traces[0]], true, "no", "a@lazynext.invalid", "a".repeat(33)]) {
    assert.equal((await save({savedAlias})).status, 400);
  }
  assert.equal((await save({ mapping:"matched" })).status,400);
  assert.equal((await s.request("reader", "observations", {...payload,policy:"pair/1"})).status,400);
  assert.equal((await s.request("writer", "observations", payload)).status,403);
  const exact = { savedAlias:traces[0] };
  assert.equal((await parse(await save(exact))).replay, false);
  assert.equal((await parse(await save(exact))).replay, true);
  assert.equal((await read()).mapping, "matched");
  const wrong = "b".repeat(32);
  assert.equal((await save({savedAlias:wrong})).status,409);
  assert.equal((await read()).mapping, "different");
  assert.equal((await save(exact)).status,409);
  const rows = (await s.db.prepare("SELECT * FROM test_records").all()).results;
  assert.equal(rows.length,1);
  assert.equal(rows[0].recipient_check, "different");
  assert.ok(!JSON.stringify(rows).includes(wrong));
  assert.ok(!JSON.stringify(await read()).includes(wrong));
  assert.equal((await save({id:"earlier", trace:traces[1]})).status,200);
  assert.equal((await save({id:"earlier", trace:traces[1],savedAlias:traces[1]})).status,409);
  assert.equal((await parse(await s.request("reader","observations",payload))).probes[1].events[0].mapping, "unverified");
});

test("identical confirmation, list, counts and ids. The actual terminal address controls the evidence", async t => {
  for (const switched of [false, true]) {
    const s=await inbox(); t.after(s.close);
    const app=await preview(s, {}, {handler:async req=>{
      const wire=await req.json();
      assert.equal(wire.trace,wire.savedAlias);
      if (switched) wire.savedAlias=traces[1-traces.indexOf(wire.trace)];
      return s.request("writer","records",wire);
    }});
    t.after(app.close);
    for (const trace of traces) {
      const result=await app.mf.dispatchFetch(app.url+"/_lazynext/submit/newsletter", {
        method:"POST",body:"email="+trace+"%40lazynext.invalid",
        headers:{"X-Lazynext-Preview":"sandbox","X-Lazynext-Release":"build-101",
          "content-type":"application/x-www-form-urlencoded"},
      });
      assert.equal(result.status, 200);
      assert.match(await result.text(),/>Subscribed</);
    }
    const reading=await parse(await s.request("reader","observations",payload));
    assert.equal(reading.policy,"pair/2");
    assert.equal(reading.probes.length,2);
    for(const [i,p] of reading.probes.entries()) {
      assert.equal(p.events.length,1);
      assert.equal(p.complete,true);
      const e=p.events[0];
      assert.equal(e.id,"subscriber-"+traces[i]);
      assert.equal(e.destination,"qa-list");
      assert.equal(e.mapping,switched?"different":"matched");
      assert.ok(e.created>0&&e.created<e.expires);
      assert.ok(!("savedAlias" in e));
    }
  }
});
