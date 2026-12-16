"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {spawnSync}=require("node:child_process");
const {join}=require("node:path");
const {readFileSync}=require("node:fs");
const {review}=require("../src/claim-review.js");
const folder=join(__dirname,"..","docs","review");
const file=name=>join(folder,name);
const exec=(args)=>spawnSync(process.execPath,[join(__dirname,"..","api","review-claims.js"),...args],{encoding:"utf8"});

test("new claims cannot be offset by removing a different phrase",()=>{
  const result=review("Fully compliant. Fully compliant.","Always online.");
  assert.equal(result.increases,1);
  assert.equal(result.remaining,1);
  assert.equal(result.rows.find(r=>r.id==="conformance").before,2);
  assert.equal(result.human_review_required,true);
});
test("compares the sample PR, omits snippets and reports only counts",()=>{
  const args=[file("before.txt"),file("proposed.txt"),file("agency.json")];
  const output=exec(args);
  assert.equal(output.status,0);
  assert.equal(JSON.parse(output.stdout).increases,3);
  assert.ok(!output.stdout.includes("unlimited scans"));
  assert.equal(exec([...args,"--fail-new"]).status,1);
  assert.equal(exec([args[0],file("revised.txt"),args[2],"--fail-new"]).status,0);
});
test("policy is data only and an unreadable review cannot silently pass",()=>{
  const rules=JSON.parse(readFileSync(file("agency.json")));
  for(const invalid of [[],{},[...rules,rules[0]],[{...rules[0],phrase:"(.*)"}],[{...rules[0],script:"invalid"}]]) {
    assert.throws(()=>review("","",invalid));
  }
  assert.throws(()=>review("", "a".repeat(50001)));
  assert.equal(exec([file("before.txt"),file("proposed.txt"),file("revised.txt")]).status,2);
  assert.equal(exec([]).status,2);
});
