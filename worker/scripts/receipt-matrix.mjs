// Deterministic safety comparison on invented states, no browser or database.
// Enumerate every reachable sequence of up to three observation rounds. A
// failure stops that sequence. The same prefix is counted only once per mode.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { transition, RUNNER_VERSION, STABLE_MS, DISPLAY_WIDTHS } from "../src/delivery/model.ts";

const scope = { mode:"fixture", origin:"http://127.0.0.1:3001", space:"example",
  reviewer:"reviewer", destination:"test-list", windowSeconds:5 };
const start = 1800000000000;
const choices = ["unknown","empty","first","replacement","duplicate","other"];
const pairs = choices.flatMap(a => choices.map(b => [a,b])).concat([["shared","shared"]]);
const valid = k => k === "first" || k === "replacement";

function ready() {
  const spec = { reviewer:scope.reviewer, kind:"newsletter", task:"work", path:"/example",
    form:"form", labels:["Email"], button:"Send", confirmation:"Done", maxRuns:1, retainDays:1 };
  let seq = 0;
  const random = () => (++seq).toString(16).padStart(32,"0");
  let ticket = transition(null,scope,"propose",spec,start,random);
  ticket = transition(ticket,scope,"authorize",{release:"r1", permission:"owner", minutes:5,
    sandboxConfirmed:true},start+10,random);
  const run = ticket.run.id;
  ticket = transition(ticket,scope,"claim",{run},start+20,random);
  const probes = ticket.run.probes;
  for (const probe of probes) ticket = transition(ticket,scope,"arm",{run,...probe,release:"r1"},start+30,random);
  return transition(ticket,scope,"browser",{run,tool:{runner:RUNNER_VERSION,browser:"Chromium-151.0"},
    probes:probes.map((p,i) => ({...p,release:"r1",signal:"confirmed",elapsedMs:3000,labelIndex:0,
      fingerprint:String(i+1).repeat(64),stableMs:STABLE_MS,displayWidths:DISPLAY_WIDTHS}))},start+3100,random);
}

// Independent rule expressed only in terms of the scenario labels, excluding
// the service's statuses, evidence digests and implementation of the verdict.
function expectation(history, signed) {
  const pair = history.at(-1);
  const identityChanged = pair.some((_, i) => new Set(history.map(p => p[i]).filter(valid)).size > 1);
  const failure = identityChanged || pair.some(k => !valid(k) && k !== "unknown");
  if (signed) return (failure || pair.includes("unknown")) ? "reopened" : "accepted";
  return failure ? "blocked" : pair.includes("unknown") ? "unknown" : "verified";
}

function check(t, pair, now) {
  const probes = t.run.probes.map(({width,trace}, i) => {
    const key = pair[i];
    const number = key === "shared" ? 6 : choices.indexOf(key);
    return {width, trace, available:key !== "unknown", matches: key === "duplicate" ? 2 :
      Number(valid(key) || key === "shared"), other:Number(key === "other"),
      digest:key === "unknown" ? null : (number*2+i).toString(16).repeat(64),
      ...(key === "shared" ? {reused:true} : {})};
  });
  try {
    return transition(t,scope,"receipts",{run:t.run.id,policy:"pair/1",probes},now);
  } catch (error) {
    // An identical receipt command is idempotent. No other error counts as a decision.
    if (error.status === 409 && error.message === "No additional receipt evidence.") return t;
    throw error;
  }
}

export function receiptMatrix() {
  const totals = { awaitingReview:0, afterReview:0, ready:0, held:0, blocked:0, reopened:0,
    staleReadWouldPass:0, disagreements:0 };
  function visit(ticket, prefix, signed) {
    const now = start + 9000 + prefix.length * 100;
    for (const pair of pairs) {
      const history = [...prefix,pair];
      const expected = expectation(history,signed);
      const next = check(ticket,pair,now);
      if (next.status !== expected) totals.disagreements++;
      assert.equal(next.status,expected,JSON.stringify({history,signed}));
      totals[signed ? "afterReview" : "awaitingReview"]++;
      const active = expected === "verified" || expected === "accepted";
      totals[active ? "ready" : expected === "unknown" ? "held" : expected]++;
      // A narrow counterfactual: remember the last readable record on each
      // side through a gap, with stable identity and no other visible fault.
      if (!active && history.every(p => p.every(k => k === "unknown" || valid(k))) &&
          pair.includes("unknown") && pair.every((_,i) => new Set(history.map(p => p[i]).filter(valid)).size === 1))
        totals.staleReadWouldPass++;
      if (history.length === 3 || expected === "reopened" || expected === "blocked") continue;
      visit(next,history,signed);
      if (expected === "verified") {
        const accepted = transition(next,scope,"accept",{run:next.run.id,reviewer:scope.reviewer,reference:"checked"},now+1);
        visit(accepted,history,true);
      }
    }
  }
  visit(ready(),[],false);
  return totals;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(receiptMatrix(),null,2));
