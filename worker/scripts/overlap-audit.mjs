// Exercise the actual practice form and receipt code on disposable local storage.
// No URL argument, account file, live bindings, saved credentials or external calls.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { inbox, preview } from "./pilot-runtime.mjs";

const measure = (values, fraction) => Number(
  [...values].sort((a,b)=>a-b)[Math.ceil(values.length*fraction)-1].toFixed(2)
);
const blocked = trace => ({ trace, complete:false, events:[], retryConflict:true });

export async function auditConcurrentForms({ pairs=24, parallel=4 }={}) {
  if (!Number.isInteger(pairs) || pairs<1 || pairs>120 ||
      !Number.isInteger(parallel) || parallel<1 || parallel>8 || parallel>pairs)
    throw Error("Use 1–120 invented pairs in groups of up to eight.");
  const sink = await inbox();
  let app;
  const time = [], writeTimes = [];
  const start = performance.now();
  const result = { type:"offline practice", pairs, parallel, submitted:0, initialExact:0,
    identicalRetries:0, conflictChecks:0, warnings:0, erasures:0, lateRetriesStopped:0 };
  try {
    app = await preview(sink);
    async function send(trace) {
      const t = performance.now();
      const response = await app.mf.dispatchFetch(app.url+"/_lazynext/submit/newsletter", {
        method:"POST", body:"email="+trace+"%40lazynext.invalid",
        headers:{"X-Lazynext-Preview":"sandbox", "X-Lazynext-Release":"build-101",
          "content-type":"application/x-www-form-urlencoded"},
      });
      assert.equal(response.status,200);
      assert.match(await response.text(),/>Subscribed</);
      result.submitted++;
      writeTimes.push(performance.now()-t);
    }
    async function observe(traces) {
      const read = await sink.request("reader","observations",{traces,policy:"pair/2"});
      assert.equal(read.status,200);
      const {policy,probes} = await read.json();
      assert.equal(policy,"pair/2");
      assert.deepEqual(probes.map(p=>p.trace),traces);
      return probes;
    }
    async function put(row) {
      const response = await sink.request("writer","records",row);
      await response.arrayBuffer();
      return response.status;
    }
    async function erase(row) {
      const response = await sink.request("eraser","receipts/"+row.trace,undefined,{
        method:"DELETE", headers:{
          authorization:"Bearer "+sink.bindings.TEST_INBOX_ERASE_TOKEN, "x-confirm-trace":row.trace,
        },
      });
      assert.equal(response.status,200);
      const outcome = await response.json();
      assert.equal(outcome.deleted,1);
      assert.equal(outcome.remaining,0);
      assert.equal(outcome.retryBlockedUntil-outcome.checkedAt,86_400_000);
      result.erasures++;
    }
    async function pair(index) {
      const t=performance.now();
      const traces=[0,1].map(()=>randomBytes(16).toString("hex"));
      const rows=traces.map(trace=>({ id:"subscriber-"+trace, trace, savedAlias:trace,
        release:"build-101", destination:"qa-list" }));
      await Promise.all([...traces,...traces,...traces].map(send));
      const initial=await observe(traces);
      for (const [i,p] of initial.entries()) {
        assert.equal(p.complete,true);
        assert.equal(p.events.length,1);
        const [e]=p.events;
        const {id, release, destination}=rows[i];
        assert.ok(e.created>0 && e.created<e.expires);
        assert.deepEqual(e,{id,release,destination,created:e.created,expires:e.expires,mapping:"matched"});
        result.initialExact++;
        result.identicalRetries+=2;
      }
      // Race an unchanged repeat with a conflicting list, build or record reference.
      // The client can lose the rejected response. The observer must still see it.
      const patch=[{destination:"unexpected"},{release:"build-102"},{id:rows[1].id}][index%3];
      const collision={...rows[0],...patch};
      const statuses = await Promise.all([put(collision),put(rows[0]),put(rows[1])]);
      assert.deepEqual(statuses,[409,200,200]);
      result.conflictChecks++;
      const both=index%3===2;
      const reverse=await observe([...traces].reverse());
      assert.deepEqual(reverse,[both?blocked(traces[1]):initial[1],blocked(traces[0])]);
      result.warnings+=both?2:1;
      // A same-row retry can race erasure on either side. After completion it must fail.
      await Promise.all(rows.map(async row=>{
        const [,status]=await Promise.all([erase(row),put(row)]);
        assert.ok(status===200 || status===410);
        const late=await put(row);
        assert.equal(late,410);
        result.lateRetriesStopped++;
      }));
      assert.deepEqual(await observe(traces),traces.map(trace=>({trace,complete:true,events:[]})));
      time.push(performance.now()-t);
    }
    for (let from=0;from<pairs;from+=parallel) {
      await Promise.all(Array.from({length:Math.min(parallel,pairs-from)},(_,i)=>pair(from+i)));
    }
    const clean=await sink.db.prepare(
      "SELECT (SELECT COUNT(*) FROM test_records) AS rows, (SELECT COUNT(*) FROM test_retry_conflicts) AS warnings, (SELECT COUNT(*) FROM closed_test_traces) AS markers"
    ).first();
    assert.deepEqual(clean,{rows:0,warnings:0,markers:2*pairs});
    return {...result,remainingRows:clean.rows,remainingWarnings:clean.warnings,
      elapsedMs:Math.ceil(performance.now()-start), submissionMedianMs:measure(writeTimes,0.5),
      submissionP95Ms:measure(writeTimes,0.95), pairP95Ms:measure(time,0.95)};
  } finally {
    try { await app?.close(); } finally { await sink.close(); }
  }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length>2) throw Error("No input expected.");
    console.log(JSON.stringify(await auditConcurrentForms(),null,2));
  } catch {
    console.error("Local overlap audit incomplete. Do not report a pass.");
    process.exitCode=1;
  }
}
