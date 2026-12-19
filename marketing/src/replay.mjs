// A teaching example, generated at build time by the same transition function
// as the private checks. Only invented display labels reach the public site.
// Never read an export, URL, company database or a visitor-supplied value here.
import { transition, RUNNER_VERSION, STABLE_MS, DISPLAY_WIDTHS } from "../../worker/src/delivery/model.ts";

const scope = {mode:"fixture", origin:"http://127.0.0.1:3001", space:"example", reviewer:"second-person", destination:"test-list", windowSeconds:5};
const spec = {reviewer:scope.reviewer, kind:"newsletter", task:"WEB-41", path:"/preview", form:"newsletter",
  labels:["Email","Work email"], button:"Subscribe", confirmation:"Subscribed", maxRuns:2, retainDays:1};
const start = 1700000000000;
const captions = {
  missing_receipt: ["Blocked","A thank-you appeared twice. The test list is empty."],
  exact_match: ["Ready for review","Two distinct records reached the right list in one round. A person must still check the form and the reply."],
  receipt_unknown: ["Hold","Both records must be visible in the same round. Read the existing records again if permitted. Do not submit again."],
  record_reused: ["Blocked","Both attempts point to one saved record. Find out why one signup overwrote or reused another."],
  receipt_changed: ["Blocked","A previously seen record changed identity. Keep both readings and investigate before another attempt."],
  misrouted: ["Blocked","One signup reached a different list. Check the destination settings and account for that extra record."],
  duplicate: ["Blocked","One attempt created a second record. Reconcile the extra record before repeating any test."],
  signed_off: ["Reviewer approved","The reviewer checked this version. The owner still controls handover and the agency decides what goes live."],
};
const display = {A:"Record A", B:"Record B", C:"Record C", X:"Same record", D:"Records A + C", W:"Other list", N:"No record", U:"Unreadable"};
const examples = [
  ["repair","A successful repair","The form shows the same thank-you before and after a fix. Which version has the two records?", [["A","B"]], true],
  ["split","Two incomplete reads","The narrow screen is readable first. The wide screen is readable later. Can you combine them?", [["A","U"],["U","B"]], false],
  ["recover","Evidence returns","Access returns. Check both original attempts together without submitting the form again.", [["A","U"],["U","B"],["A","B"]], false],
  ["reuse","One record used twice","Both attempts look successful. The list gives them the same record number.", [["X","X"]], false],
  ["wrong","Wrong list","Two records arrived. One went to a different destination.", [["A","W"]], false],
  ["replace","A changed record","One record disappears during a gap in access. A different record takes its place.", [["A","U"],["U","B"],["C","B"]], false],
  ["late","A late duplicate","Both signups arrived once. A later check finds an additional record after approval.", [["A","B"],["D","B"]], true],
  ["lost","Evidence disappears","The reviewer approved the fix. The next permitted check cannot read one of the records.", [["A","B"],["U","B"]], true],
];

// A fixed clock, fixture identities and report inputs keep this deterministic.
// Use the actual approval, claim, reservation, receipt and reviewer transitions.
export function replayCases() {
  return examples.map(([id,label,question,pairs,review]) => {
    let ticket=null, time=start, seq=0;
    const rows=[];
    const act=(action,data,elapsed=20)=>{
      time+=elapsed;
      ticket=transition(ticket,scope,action,data,time,()=> (++seq).toString(16).padStart(32,"0"));
    };
    function setup(n) {
      const release="build-"+n;
      act("authorize",{release,permission:"preview-"+n,minutes:5,sandboxConfirmed:true});
      const run=ticket.run.id;
      act("claim",{run});
      const probes=ticket.run.probes;
      for(const p of probes) act("arm",{run,...p,release});
      act("browser",{run, tool:{runner:RUNNER_VERSION,browser:"Chromium-151.0"},
        probes:probes.map((p,i)=>({...p,release,signal:"confirmed",elapsedMs:3000,
          labelIndex:n===101?0:1, fingerprint:String(i+1).repeat(64),stableMs:STABLE_MS,displayWidths:DISPLAY_WIDTHS}))},3000);
      return run;
    }
    function observe(keys,step) {
      const {id:run,probes}=ticket.run;
      act("receipts",{run,policy:"pair/1",probes:probes.map(({width,trace},i)=>{
        const k=keys[i];
        return {width,trace,available:k!=="U",matches:k==="D"?2:"NUW".includes(k)?0:1,other:k==="W"?1:0,
          digest:k==="U"?null:("ABCXDWNU".indexOf(k)*2+i).toString(16).repeat(64),...(k==="X"?{reused:true}:{})};
      })},5100);
      record(keys,step);
    }
    function record(keys,step){
      const {status,reason}=ticket;
      const [heading,next]=captions[reason]??[];
      if (!heading) throw new Error("Replay needs a safe caption for this result.");
      rows.push({step,values:keys.map(k=>display[k]),status,reason,
        heading:status==="reopened"?"Reopened":heading,
        next:status==="reopened"?"Withdraw the handover. "+(reason==="receipt_unknown"
          ?"One reading is unavailable. Ask the owner to reconcile it. There is no proof that a signup was lost.":next):next});
    }
    act("propose",spec);
    observeAfterOriginal();
    function observeAfterOriginal() {
      const run=setup(101);
      observe(["N","N"],"101 · Original");
      act("repair",{reference:"repair-42"});
      act("reconcile",{reference:"original-accounted",confirmed:true});
      act("cost",{run,humanMinutes:10,directCents:0});
    }
    const run=setup(102);
    for(const [n,pair] of pairs.entries()) {
      observe(pair,n===0?"102 · Retest":"102 · Read "+(n+1));
      if(n===0 && review) {
        act("accept",{run,reviewer:scope.reviewer,reference:"example-check",visualReview:true});
        record(pair,"102 · Review");
      }
    }
    return {id,label,question,rows};
  });
}

function card(row,n){
  return `<section class="trace-frame" data-round="${n}" data-status="${row.status}">
    <div class="trace-top"><h3>${row.step}</h3><span>${row.heading}</span></div>
    <div class="trace-pair">${row.values.map((v,i)=>`<div><b>${i?1280:390} px</b><span>Subscribed</span><strong>${v}</strong></div>`).join("")}</div>
    <p>${row.next}</p></section>`;
}

export function replayMarkup() {
  const cases = replayCases();
  return `<div class="example-list" id="replay">
    <div class="trace-choices" hidden>
      <label for="scenario">Choose a situation</label>
      <select id="scenario">${cases.map(e=>`<option value="${e.id}">${e.label}</option>`).join("")}</select>
    </div>
    <div class="trace-window">${cases.map(e=>`<article class="trace-case" id="case-${e.id}">
      <h2>${e.label}</h2><p>${e.question}</p>
      ${e.rows.map(card).join("")}
    </article>`).join("")}</div>
    <div class="trace-controls" hidden>
      <button id="previous-round" type="button">Back</button>
      <span id="round-number"></span>
      <button id="next-round" type="button">Next</button>
    </div>
    <div class="trace-export" hidden><button id="case-note" type="button">Save full example (.txt) ↓</button></div>
    <p id="round-change" class="trace-live" aria-live="polite" aria-atomic="true"></p>
  </div>`;
}
