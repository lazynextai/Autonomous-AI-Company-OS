import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { compareConnectors, connector, sharedFieldSample, separateFieldsSample } from "../scripts/overlap-check.mjs";
import { recordForInbox } from "../src/delivery/subscriber.ts";

test("selector reuse across 15 pairs finds what the serial control missed",()=>{
  const before=connector(sharedFieldSample,3),after=connector(separateFieldsSample,3);
  const result=compareConnectors(before,after);
  assert.ok(result.controlBefore && result.controlAfter);
  assert.equal(result.status,"sample matched");
  assert.deepEqual([result.pairs,result.orders,result.initial,result.previouslyHidden,result.remaining],[15,23490,20580,3630,0]);
  assert.deepEqual(result.example,{format:"lazynext-overlap/1",pair:"AB",steps:"ABab"});
  assert.throws(()=>compareConnectors(before,connector(separateFieldsSample,2)));
  const fixed=connector(separateFieldsSample,1);
  const problem=compareConnectors(fixed,connector(sharedFieldSample,1));
  assert.equal(problem.status,"hold");
  assert.equal(problem.regressions,1372);
  assert.equal(problem.regression.steps,"ABab");
});

test("a copied email, unsupported mappings and private errors fail closed",()=>{
  const ref=connector(separateFieldsSample,1);
  const fake=connector(separateFieldsSample,1,(a,s)=>({...recordForInbox(a,s),mappedEmail:a.trace+"@lazynext.invalid"}));
  for(const adapter of [fake,connector(()=>{throw Error("operator-private");},1),connector(()=>()=>1,1)]) {
    const result=compareConnectors(ref,adapter);
    assert.equal(result.controlAfter,false);
    assert.equal(result.status,"hold");
    assert.doesNotMatch(JSON.stringify(result),/operator-private|@|\.invalid|subscriber-/);
  }
  assert.throws(()=>connector(separateFieldsSample,5));
});

test("the offline replay accepts only the small public format",t=>{
  const folder=mkdtempSync(join(tmpdir(),"overlap-"));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const name=join(folder,"order.json");
  const cli=fileURLToPath(new URL("../scripts/overlap-check.mjs",import.meta.url));
  const run=raw=>{
    writeFileSync(name,raw);
    return spawnSync(process.execPath,[cli,name],{encoding:"utf8"});
  };
  const sample='{"format":"lazynext-overlap/1","pair":"AB","steps":"ABab"}';
  const output=run(sample);
  assert.equal(output.status,0);
  const {compare}=JSON.parse(output.stdout);
  assert.equal(compare.shared.firstProblem,3);
  assert.equal(compare.fixed.outcome,"ok");
  for(const raw of [sample.replace('"AB"', '"AB","pair":"AB"'), sample+" ".repeat(260),
      sample.replace("ABab","private"),"null","{}",'{"payload":"private"}']){
    const fail=run(raw);
    assert.equal(fail.status,2);
    assert.doesNotMatch(fail.stderr,/private(?!\\\/)/);
    assert.equal(fail.stdout,"");
  }
  assert.doesNotMatch(readFileSync(cli,"utf8"),/fetch\s*\(|https?:\/\//);
});
