import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { replayCases, replayMarkup } from "../src/replay.mjs";

const get = n => readFileSync(new URL("../public/"+n,import.meta.url),"utf8");
test("all public repair decisions come from the private decision rules with invented input",()=>{
  const cases=replayCases();
  assert.deepEqual(cases,replayCases());
  assert.deepEqual(Object.fromEntries(cases.map(c=>[c.id,c.rows.at(-1).status])),{
    repair:"accepted", split:"unknown", recover:"verified", reuse:"blocked", wrong:"blocked",
    replace:"blocked", late:"reopened", lost:"reopened",
  });
  assert.deepEqual(cases.find(c=>c.id==="late").rows.map(r=>r.status),["blocked","verified","accepted","reopened"]);
  assert.deepEqual(cases.find(c=>c.id==="recover").rows.map(r=>r.status),["blocked","unknown","unknown","verified"]);
  assert.equal(cases.find(c=>c.id==="replace").rows.at(-1).reason,"receipt_changed");
  assert.equal(cases.find(c=>c.id==="reuse").rows.at(-1).reason,"record_reused");
  assert.ok(cases.every(c=>c.rows[0].reason==="missing_receipt"));
  assert.ok(get("replay.html").includes(replayMarkup()));
  assert.doesNotMatch(replayMarkup(), /@|https?:|[a-f0-9]{24}|fingerprint|token|credential|trace_id|127\.0\.0\.1/i);
  assert.doesNotMatch(get("replay.js"), /fetch\(|XMLHttpRequest|WebSocket|localStorage|sessionStorage|sendBeacon|document\.cookie|mailto:|innerHTML/);
  assert.ok(get("sitemap.xml").includes("https://lazynext.com/replay"));
});
