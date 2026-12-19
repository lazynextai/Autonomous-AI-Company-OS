import test from "node:test";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {pageNames, render, connectorCatalogue} from "../src/render.mjs";

const get = name => readFileSync(new URL('../public/'+name,import.meta.url),"utf8");

test("agency pages share a sample report with accurate dimensions and alternative text", () => {
  for (const name of pageNames) {
    const legal = ['legal','terms','privacy'].includes(name);
    const image = legal ? 'favicon.png' : 'signup-review.png';
    const png = readFileSync(new URL('../public/'+image,import.meta.url));
    assert.equal(png.subarray(1,4).toString(), 'PNG');
    const sizes = [png.readUInt32BE(16),png.readUInt32BE(20)];
    assert.deepEqual(sizes,legal ? [128,128] : [1200,630]);
    const html = get(name+'.html');
    for (const attr of ['property="og:image"','name="twitter:image"']) {
      assert.ok(html.includes(`<meta ${attr} content="https://lazynext.com/${image}">`));
    }
    assert.ok(html.includes(`<meta name="twitter:card" content="${legal?'summary':'summary_large_image'}">`));
    assert.ok(html.includes(`property="og:image:width" content="${sizes[0]}"`));
    assert.ok(html.includes(`property="og:image:height" content="${sizes[1]}"`));
    if (!legal) {
      assert.match(html,/property="og:image:alt" content="Sample signup report\./);
      assert.match(html,/name="twitter:image:alt" content="Sample signup report\./);
    }
  }
});

test('published pages match the source fragments and use local assets', () => {
  for (const page of pageNames) {
    const content = get(page+'.html');
    assert.equal(content, render(page), 'Regenerate with node marketing/src/render.mjs');
    assert.doesNotMatch(content, /{{|unlimited|24\/7|\$0\.18|start a free trial|billing is live|12 agents|src="https?:/i);
    assert.doesNotMatch(content, /<form\b/);
    for (const [, path, fragment] of content.matchAll(/href="\/([^"#?]*)(?:#([^\"]+))?"/g)) {
      const dest = !path ? "index.html" : path.endsWith("/") ? path+"index.html" : path.includes(".") ? path : path+".html";
      const text = get(dest);
      if (fragment) assert.ok(text.includes('id="'+fragment+'"'),dest);
    }
    assert.equal((content.match(/<h1\b/g) || []).length,1);
  }
  assert.doesNotMatch(get("site.js"), /fetch\(|XMLHttpRequest|localStorage|sendBeacon|document.cookie/);
  assert.doesNotMatch(get("llms.txt"), /real billing|runs itself|autonomous company/i);
  assert.match(get('pricing.html'), /100 per IP and 500 per license/);
  assert.match(get('pilot.html'), /mailto:support@lazynext.com/);
  assert.doesNotMatch(get('pilot.html').split('<footer')[0], /mailto:|id="draft"|<textarea|type="email"|Open a private job/);
  for (const page of ['index','docs','pilot','pricing']) {
    assert.match(get(page+'.html'), /Customer access is closed/);
    const main = get(page+'.html').split('<footer')[0];
    assert.doesNotMatch(main, /mailto:|first email|redacted ticket|open a job with their code|request a supervised pilot|guests can join|give each code/i);
  }
  assert.equal(get('brief.js'),readFileSync(new URL('../../workspace/public/brief.js',import.meta.url),'utf8'));
  for (const name of ['brief.js','planner.js']) {
    assert.doesNotMatch(get(name), /fetch\(|XMLHttpRequest|localStorage|sessionStorage|sendBeacon|document.cookie|mailto:/);
  }
});

test('the public sample includes a blocker, verified retest and explicit unknown with no private traces', () => {
  const {original,retest,unresolved_example,customer_accepted,synthetic} = JSON.parse(get('sample.json'));
  assert.ok(synthetic && customer_accepted===false);
  assert.deepEqual([original.result,retest.result,unresolved_example.result],['blocked','verified','unknown']);
  for (const [run, count] of [[original,0],[retest,1]]) {
    assert.deepEqual(run.evidence.map(p=>p.width), [390,1280]);
    assert.ok(run.evidence.every(p=>p.browser==='confirmed' && p.matching_receipts===count && !p.other_destinations));
  }
  assert.doesNotMatch(get("sample.json"),/@|https?:|[a-f0-9]{24}|token|credential|request_hash|trace/i);
});

test('published comparison is reproducible from the observation rows and has no client counts', () => {
  const b = JSON.parse(get('benchmark.json'));
  assert.equal(b.external_clients+b.human_reviews,0);
  assert.equal(b.observation_policy,'pair/1');
  const evaluation = readFileSync(new URL('../../docs/delivery/evaluation.md', import.meta.url), 'utf8');
  for (const figure of [b.timing.median_ms, b.timing.p90_ms]) {
    assert.ok(evaluation.includes(figure.toLocaleString('en-US') + ' ms'));
  }
  assert.ok(evaluation.includes(b.checker_revision));
  assert.equal(b.unique_cases,60);
  assert.equal(new Set(b.one_run.map(x=>x.case)).size,60);
  assert.equal(b.repeats,3);
  assert.equal(b.timing.attempts,b.repeats*b.unique_cases);
  assert.ok(b.timing.p90_ms>=b.timing.median_ms && b.timing.median_ms>0);
  assert.match(b.checker_revision,/^[a-f0-9]{40}$/);
  assert.ok(get('benchmark.html').includes(b.checker_revision.slice(0,7)));
  assert.doesNotMatch(get('benchmark.json'),/https?:|@|trace_id|access_token|\.invalid/);
  const grouped = kind => b.one_run.filter(r=>r.truth===kind);
  const bad=grouped('broken'), good=grouped('good'), ambiguous=grouped('unresolved').concat(grouped('out_of_scope'));
  assert.deepEqual([bad.length,good.length,ambiguous.length],[34,11,15]);
  for (const [method,metrics] of Object.entries(b.counts_per_run)) {
    const check = (rows,decision) => [rows.filter(r=>r.decision[method]===decision).length,rows.length];
    assert.deepEqual(check(bad,'verified'),metrics.false_approval);
    assert.deepEqual(check(good,'blocked'),metrics.false_alarm);
    assert.deepEqual(check(ambiguous,'verified'),metrics.unjustified_pass);
    assert.deepEqual(check(b.one_run,'unknown'),metrics.unknown_all);
  }
  assert.deepEqual(b.counts_per_run.fixed_ui_axe_receipt.false_approval,[0,34]);
  assert.deepEqual(b.counts_per_run.journey.false_approval,[0,34]);
  assert.deepEqual(b.counts_per_run.journey.unknown_all,[15,60]);
  assert.deepEqual(b.counts_per_run.fixed_ui_axe_receipt.unknown_all,[17,60]);
  assert.deepEqual(b.one_run.filter(r=>r.decision.fixed_ui_axe_receipt!==r.decision.journey).map(r=>r.case),
    ['mobile_hidden','desktop_hidden']);
  assert.equal(b.confirmation_ms,2500);
  assert.deepEqual(b.display_only_widths,[340,768,1440]);
  const html = get('benchmark.html');
  assert.match(html, /checklist left two more cases open/);
  assert.doesNotMatch(html, /\{\{count-/);
  assert.ok(html.includes(`all ${b.timing.attempts} attempts`));
  for (const n of [bad.length,good.length,b.unique_cases,ambiguous.length]) {
    assert.ok(html.includes(`out of ${n}</th>`));
  }
  assert.equal(b.runner,JSON.parse(get('sample.json')).runner);
  const limited = b.one_run.filter(r=>r.truth==='out_of_scope');
  assert.ok(limited.every(r=>r.submissions===0));
  const inspect = name=>b.one_run.find(r=>r.case===name).decision.journey;
  assert.equal(inspect('transparent_form'),'blocked');
  assert.equal(inspect('covered_form'),'unknown');
  assert.equal(inspect('below_fold'),'verified');
  for (const example of ['button_colour','label_colour','confirmation_colour','confirmation_delay','temporary_error'])
    assert.equal(inspect(example),'blocked');
  for (const example of ['thin_contact','desktop_menu','small_phone','consent_field'])
    assert.equal(inspect(example),'unknown');
  const sample = JSON.parse(get('sample.json'));
  assert.equal(sample.receiptPolicy,"pair/1");
  assert.deepEqual(sample.displayOnly,b.display_only_widths);
  assert.equal(sample.confirmationMs,b.confirmation_ms);
  assert.ok(get('index.html').includes('$450 proposed for 30 days'));
});

test('opaque status and commits cannot be presented as verified uptime or deployment', () => {
  const status=get('status.html');
  assert.doesNotMatch(status,/no-cors|>shipped<|answering now/);
  assert.match(status,/Some checks are unconfirmed/);
  assert.match(status,/redirect:'error'/);
});

test("the published example works with the hosted project scanner and matches its limits", async () => {
  const {inlineProject, filesSchema} = await import("../../ai-slop-checker/api/inline-project.js");
  const doc = get("docs.html");
  assert.ok(doc.includes("<code>POST /scan-project</code>"));
  assert.ok(doc.includes(`up to ${filesSchema.maxItems} files`));
  const {items: {properties: {text}}} = filesSchema;
  assert.ok(doc.includes(`${text.maxLength / 1024} KiB per file`));
  assert.ok(doc.includes("128 KiB in total"));
  const files = Array.from({length: 4}, (_, index) => ({
    name: `part-${index}.md`, text: "word".padEnd(text.maxLength, " "),
  }));
  assert.equal(inlineProject({files}).files.length, files.length);
  assert.throws(() => inlineProject({files: [...files, {name: "more.md", text: "x"}]}),
    {status: 413});
  const example = doc.match(/aria-label="Example project request body"><code>([^<]+)<\/code>/);
  assert.ok(example);
  const body = JSON.parse(example[1]);
  const result = inlineProject(body);
  assert.equal(result.files.length, 1);
  assert.equal(result.files[0].file, body.files[0].name);
  assert.ok(result.files[0].report);
});

test("connector catalogue distinguishes available read checks from actual proof", () => {
  const data=JSON.parse(get("connectors.json"));
  assert.deepEqual(data,connectorCatalogue());
  assert.ok(data.connectors.every(c=>c.installation==="unknown" && c.delivery==="unverified" && !c.included_in_pilot));
  assert.equal(new Set(data.connectors.map(c=>c.id)).size,45);
  const doc=get("docs.html");
  for(const {id} of data.connectors) assert.ok(doc.includes("<code>"+id+"</code>"));
  assert.doesNotMatch(get("connectors.json"),/https?:|token|last_error|keystore|@|probe.ok/);
});

test("two identical confirmation panels do not imply the same destination",()=>{
  const example=JSON.parse(get("routing.json"));
  const [wrong, correct]=example.cases;
  assert.equal(example.customers + example.reviewers,0);
  assert.equal(example.same_visible_result,true);
  assert.deepEqual(wrong.confirmation_images,correct.confirmation_images);
  const image=readFileSync(new URL("../public/confirmation.png",import.meta.url));
  assert.equal(createHash("sha256").update(image).digest("hex"),wrong.confirmation_images["390"]);
  assert.deepEqual(example.cases.map(x=>x.status),["blocked","verified"]);
  for(const item of example.cases){
    assert.deepEqual(item.browser,["confirmed","confirmed"]);
    assert.deepEqual(item.receipts.map(r=>r.width),[390,1280]);
    for(const r of item.receipts){
      assert.ok(r.available);
      assert.deepEqual([r.matches,r.other],item===wrong?[0,1]:[1,0]);
    }
  }
  assert.doesNotMatch(get("routing.json"),/@|https?:|trace|token|localhost/i);
});

test("planning references have a closed vocabulary and cannot carry arbitrary inputs", async () => {
  const {readBrief} = await import("../public/brief.js");
  const outputs = new Set();
  for (const need of "RMEK") for (const size of "123X") for (let n=0;n<16;n++) {
    const code = "LN-"+need+size+"-"+n.toString(2).padStart(4,"0");
    const b = readBrief(code.toLowerCase());
    assert.equal(b.code,code);
    assert.ok(b.text.includes("Customer access is closed"));
    assert.equal(b.title==="Possible fit", need==="R" && size!=="X" && n===15);
    outputs.add(b.text);
  }
  assert.equal(outputs.size,256);
  for(const value of ["LN-R3-1111?next", "LN-E9-1111", "client@example.invalid", "<script>", null, 1, "LN-R3-1111 x"]) {
    assert.equal(readBrief(value),null);
  }
});
