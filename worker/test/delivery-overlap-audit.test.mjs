import test from "node:test";
import assert from "node:assert/strict";
import { auditConcurrentForms } from "../scripts/overlap-audit.mjs";

test("overlapping signups survive repeats, conflicts and removal in the disposable practice services",async()=>{
  const r=await auditConcurrentForms({pairs:6,parallel:3});
  assert.deepEqual([r.submitted,r.identicalRetries,r.initialExact],[36,24,12]);
  assert.deepEqual([r.conflictChecks,r.warnings],[6,8]);
  assert.deepEqual([r.erasures,r.lateRetriesStopped,r.remainingRows,r.remainingWarnings],[12,12,0,0]);
  assert.ok(r.submissionMedianMs>=0 && r.submissionP95Ms>=r.submissionMedianMs && r.pairP95Ms>0);
});

test("the local exercise bounds inputs",async()=>{
  for (const config of [{pairs:0},{pairs:121},{parallel:9},{pairs:4.5},{parallel:0}])
    await assert.rejects(auditConcurrentForms(config),/invented pairs/);
});
