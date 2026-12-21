import test from "node:test";
import assert from "node:assert/strict";
import {checkMapping} from "../scripts/mapping-check.mjs";
import {newsletter,recordForInbox} from "../src/delivery/subscriber.ts";

const list = "trial";
const basic = email => newsletter(email,list);
const form = (map = basic) => ({expectedList:list,map});
test("three local forms keep each subscriber stable even when retried in reverse order", () => {
  for (const n of [1,2,3]) {
    const result = checkMapping(Array.from({length:n},()=>form()));
    assert.equal(result.state,"sample matched");
    assert.equal(result.localCalls,n * 4);
    assert.equal(result.deliberateChanges,n * 6);
    assert.doesNotMatch(JSON.stringify(result), /@|[a-f0-9]{32}|subscriber-/);
  }
});
test("a capture that echoes input or assumes the list cannot pass the negative controls", () => {
  for (const field of ["id","destination","email"]) {
    const remember = new Map();
    const report = checkMapping([form(email=>{
      const subscriber = basic(email);
      remember.set(email.slice(0,32),subscriber);
      return subscriber;
    })],(attempt,s)=>recordForInbox(attempt,{...s,[field]:remember.get(attempt.trace)[field]}));
    assert.equal(report.state,"hold");
    assert.deepEqual(report.findings,["Form 1 · Capture hid a changed " + field]);
  }
});
test("mistakes and thrown messages never echo source values or internal configuration", () => {
  let serial = 0;
  for (const bad of [()=>null,()=>{throw Error("sensitive");},email=>({...basic(email),id:"shared"}),
    email=>({...basic(email),id:"item" + (++serial)}),email=>({...basic(email),email:"sensitive@invalid.test"}),
    email=>({...basic(email),destination:"sensitive"})]) {
    const result = checkMapping([form(),form(bad)]);
    assert.equal(result.state,"hold");
    assert.ok(result.findings.length > 0);
    assert.doesNotMatch(JSON.stringify(result), /sensitive|@|[a-f0-9]{32}|subscriber-/);
  }
  assert.equal(checkMapping([form()],(a,b)=>({...recordForInbox(a,b),unexpected:1})).state,"hold");
  for (const invalid of [[],[form(),form(),form(),form()],[form(),{...form(),expectedList:"other"}]])
    assert.throws(()=>checkMapping(invalid));
});
