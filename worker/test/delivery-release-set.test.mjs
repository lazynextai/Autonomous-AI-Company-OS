import test from "node:test";
import assert from "node:assert/strict";
import { reconcile, singleReceipt, validRequest } from "../src/delivery/release-set.ts";
import { exampleSet, matrix, vary } from "../scripts/release-set-matrix.mjs";

test("all one to three form combinations agree with a separate original-row comparison", async () => {
  assert.deepEqual(await matrix(), {
    combinations: 47988, unchanged: 3, altered: 47985, visibleWithSameTotal: 13705,
    visibleWithSameCountsPerAttempt: 816, fullComparisonMisses: 0, reconciliationMisses: 0,
    alignedReorderings: 746, deniedReusedRecords: 22, heldIncomplete: 3,
  });
});

test("holds incomplete, malformed and out-of-window requests before any database read", async () => {
  const {request, records, now} = exampleSet();
  const a = request.attempts;
  for (const bad of [
    {}, null, ...[0, 1, 3, 5].map(n => ({...request, attempts:a.slice(0,n)})),
    {...request, attempts:[...a, ...a]}, {...request, attempts:[a[0], a[0]]},
    {...request, attempts:[a[0], {...a[1], armedAt:now}]},
    {...request, attempts:[a[0], {...a[1], observedAt:now+1}]},
    {...request, attempts:[a[0], {...a[1], digest:null}]},
    {...request, destination:"https://example.invalid"}, {...request, release:""},
    {...request, asOf:now+1}, {...request, validUntil:now}, {...request, validUntil:now+86400000},
  ]) {
    assert.equal(validRequest(bad, now), false);
    assert.equal(await reconcile(bad, records, true, now), "incomplete");
  }
  for (const r of [{}, null, {...records[0], expires:now}, {...records[0], created:now+1},
          {...records[0], trace:"f".repeat(32)}, {...records[0], id:"unexpected/field"}]) {
    assert.equal(await reconcile(request,[r, ...records.slice(1)],true,now),"incomplete");
  }
  assert.equal(await reconcile(request,records,false,now),"incomplete");
  assert.equal(await reconcile(request,[...records,records[0]],true,now),"incomplete");
});

test("a missing entry on one form and a duplicate on another preserve the total and stop handover", async () => {
  const {request,records,now} = exampleSet();
  const changed = records.slice(1).flatMap((row,n) => vary(row,n===3?"extra":"same"));
  assert.equal(changed.length,6);
  assert.equal(await reconcile(request,changed,true,now),"duplicate");
  for (const [fault, answer] of [["late","timing"],["different","changed"],["absent","missing"],["other-list","misrouted"]]) {
    assert.equal(await reconcile(request,[...vary(records[0],fault),...records.slice(1)],true,now),answer);
  }
  const others = records.slice(1);
  assert.equal(await reconcile(request,[{...records[0], release:"before"},...others],true,now),"misrouted");
  assert.equal(await reconcile(request,[{...records[0], created:now-31000},...others],true,now),"timing");
});

test("distinct traces and correct individual receipts do not excuse a shared identity across forms",async () => {
  const {request,records,now} = exampleSet(2);
  records[2].id=records[0].id;
  request.attempts[2].digest=await singleReceipt(records[2]);
  assert.notEqual(request.attempts[0].digest, request.attempts[2].digest);
  for (const i of [0,2]) {
    const pair={...request,attempts:request.attempts.slice(i,i+2)};
    assert.equal(await reconcile(pair, records.slice(i,i+2),true,now),"aligned");
  }
  assert.equal(await reconcile(request,records,true,now),"shared");
});
