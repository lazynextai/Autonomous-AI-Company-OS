import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { overlapPlans, overlapRecipe, overlapExample, compareOverlap, replayOverlap, readLabOrder } from "../public/order-overlap.js";

test("reopening an order accepts only the saved shape and a legal schedule",()=>{
  const serial = {format:"lazynext-order/1",forms:2,steps:"ADBA"};
  assert.deepEqual(readLabOrder(JSON.stringify(serial)+"\n"),serial);
  for (const steps of overlapPlans()) {
    const order=overlapRecipe("AC",steps);
    assert.deepEqual(readLabOrder(JSON.stringify(order)),order);
  }
  const raw = JSON.stringify(serial);
  for (const text of [null, "", "{", "[]", "null", raw.repeat(9),
    raw.replace('"forms"', '"forms":1,"forms"'),
    raw.replace("2,", "2.0,"), raw.replace("ADBA","AAAB"),
    raw.replace("ADBA","F"),raw.replace("ADBA",""),
    JSON.stringify({...serial,trace:"unexpected"}),JSON.stringify({...serial,steps:["AB"]}),
    JSON.stringify({...overlapRecipe("AB","ABab"),steps:"ABaa"})]) {
    assert.throws(()=>readLabOrder(text),/unchanged lab order|Check the file/);
  }
});

// Independent oracle. Generate unrestricted permutations first and only
// then check the constraints. Also simulate which address each end reads.
function* permutations(rest, path="") {
  if (!rest) yield path;
  for (const letter of rest) yield* permutations(rest.replace(letter,""),path+letter);
}
function reference() {
  const plans = new Map();
  for (const jobs of ["AB","ABC","ABD","ABCD","ABCE","ABDF"]) {
    for (const steps of permutations(jobs+jobs.toLowerCase())) {
      const earlier = (a,b)=>steps.indexOf(a)<steps.indexOf(b);
      if (![...jobs].every(c=>earlier(c,c.toLowerCase()))) continue;
      if (["AC","BD","CE","DF"].some(([a,b])=>jobs.includes(b) && !earlier(a,b))) continue;
      const shared = [...steps].some((name,i) => {
        if (name===name.toUpperCase()) return false;
        const writer = steps.slice(0,i).match(/[A-F]/g).at(-1);
        return "ace".includes(name) !== "ACE".includes(writer);
      });
      plans.set(steps,shared);
    }
  }
  return plans;
}

test("all starts and finishes are covered exactly once and agree with the independent oracle",()=>{
  const plans=reference();
  assert.equal(plans.size,1566);
  for (const [limit,total] of [[0,6],[1,96],[2,1566]]) {
    const seq=[...overlapPlans(limit)];
    assert.equal(seq.length,total);
    assert.equal(new Set(seq).size,total);
    assert.equal(seq.every(s=>plans.has(s) && s.length<=2*(limit+2)),true);
  }
  for (const [steps,shared] of plans) {
    const input=overlapRecipe("AB",steps);
    const before=replayOverlap(overlapExample("shared"),input);
    assert.equal(before.result!=="ok",shared,steps);
    assert.equal(replayOverlap(overlapExample("fixed"),input).result,"ok",steps);
  }
});

test("published example counts and failed partial repairs are reproducible",()=>{
  for (const [kind,first,found,hidden] of [
    ["shared","ABab",1372,324],["double","ABCabc",1292,0],["second","ACEBaceb",124,124],
  ]) {
    const t=compareOverlap("AB",overlapExample(kind),overlapExample("fixed"));
    assert.equal(t.first.steps,first);
    assert.deepEqual([t.total,t.overlapping,t.serialHeld,t.afterHeld,t.fixed,t.missed],[1566,1544,0,0,found,hidden]);
  }
  const change=compareOverlap("EF",overlapExample("shared"),overlapExample("double"));
  assert.ok(change.fixed>0 && change.lost>0 && change.stillHeld>0);
  assert.equal(replayOverlap(overlapExample("shared"),change.regression).result,"ok");
  assert.equal(replayOverlap(overlapExample("double"),change.regression).result,"extra");
  assert.match(readFileSync(new URL("../public/benchmark.html",import.meta.url),"utf8"), /1,544 overlapping orders, 1,372 failed/);
});

test("invalid plans and private adapter details cannot enter a saved example",()=>{
  for (const input of ["aABb","CABcab","AaBab","ABCCDbacdc","ABabEe","AABbab","ABCab","ABab\n",[],null])
    assert.throws(()=>overlapRecipe("AB",input));
  for (const pair of ["AA","BA","ax","AZ","AB\n",null]) assert.throws(()=>overlapRecipe(pair,"ABab"));
  assert.throws(()=>[...overlapPlans(3)]);
  const input=overlapRecipe("CD","ABab");
  assert.throws(()=>replayOverlap(overlapExample("fixed"),{...input,private:"no"}));
  const failed=replayOverlap(()=>{throw Error("private detail");},input);
  assert.equal(failed.result,"unknown");
  const data=JSON.stringify([failed,replayOverlap(overlapExample("fixed"),input)]);
  assert.doesNotMatch(data,/private|invalid|@|saved-|test-list|[a-f0-9]{32}/);
  for(const path of ["order-engine.js","order-overlap.js","retry.js"])
    assert.doesNotMatch(readFileSync(new URL("../public/"+path,import.meta.url),"utf8"),
      /fetch\s*\(|XMLHttpRequest|sessionStorage|localStorage|sendBeacon|document\.cookie|innerHTML|eval\(|import\(/);
});
