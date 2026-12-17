"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const worker = require("../api/worker.js");
const { scanProject } = require("../src/project-scanner.js");

const files = [
  { name: "a.md", text: "We harness our truly robust solution to seamlessly unlock opportunities." },
  { name: "b.html", text: "<h1>AI-powered solution</h1>" },
  { name: "c.css", text: ".label { text-transform: uppercase; letter-spacing: 0.2em; }" },
  { name: "d.js", text: 'const className = "rounded-3xl";' },
];
function submit(pathname, body, headers = {}) {
  return worker.fetch(new Request("https://example.invalid/" + pathname, {
    method: "POST", headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body),
  }), {}, {});
}
async function rpc(method, args) {
  const res = await submit("mcp", { jsonrpc: "2.0", id: 10, method,
    params: args && { name: "scan_project", arguments: args } });
  assert.equal(res.status, 200);
  return res.json();
}

test("supplied files agree with local directory scoring for all four file kinds and profiles", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slop-compare-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const item of files) fs.writeFileSync(path.join(dir, item.name), item.text);
  for (const profile of [undefined, "default", "strict", "lenient"]) {
    const opts = { profile, topFiles: 1 };
    const reference = JSON.parse(JSON.stringify(scanProject(dir, opts)));
    const res = await submit("scan-project", { files, ...opts });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const report = await res.json();
    assert.equal(report.root, "inline");
    assert.equal(report.summary.filesScanned, 4);
    assert.deepEqual(report.files.map(entry => entry.kind), ["prose", "markup", "styles", "code"]);
    assert.ok(report.summary.totalMatches > 0);
    assert.equal(report.topFiles.length, 1);
    for (const key of ["summary", "topFiles", "categories"]) assert.deepEqual(report[key], reference[key]);
    for (const entry of report.files)
      assert.deepEqual(entry, reference.files.find(other => other.file === entry.file));
  }
});

test("MCP advertises the cloud input and shares REST results", async () => {
  const listing = (await rpc("tools/list")).result.tools.find(item => item.name === "scan_project");
  assert.deepEqual(listing.inputSchema.required, ["files"]);
  assert.equal(listing.inputSchema.properties.dir, undefined);
  const input = { files, profile:"strict", topFiles:2 };
  const expected = await (await submit("scan-project",input)).json();
  const { result } = await rpc("tools/call",input);
  assert.deepEqual(result.structuredContent,expected);
  assert.deepEqual(JSON.parse(result.content[0].text),expected);
  const blocked = await rpc("tools/call",{ files,dir:"./input" });
  assert.equal(blocked.error.code,-32000);
  const spec = await (await worker.fetch(new Request("https://example.invalid/openapi.json"),{},{})).json();
  const schema = spec.paths["/scan-project"].post.requestBody.content["application/json"].schema;
  assert.equal(schema.properties.files.$ref, "#/components/schemas/InlineFiles");
  assert.equal(spec.components.schemas.InlineFiles.maxItems, listing.inputSchema.properties.files.maxItems);
});

test("rejects ambiguous sources, malformed labels, hidden or generated content and invalid options", async () => {
  const invalidNames = ["", "a/../z.md", "/a.md", "C:\\temp\\file.md", "https://example.invalid/a.md",
    "db/.env", ".git/info.md", "src//a.md", "dist/styles.css", "code.min.js", "asset.png", "note\u0000.md"];
  for (const input of [
    null, [], {}, { files:[] }, { files:null }, { files:[null] }, {files:[files[0],files[0]]},
    { files, url:"https://example.invalid" }, {files,dir:"."}, {files,profile:"special"}, {files,topFiles:0},
    { files,topFiles:1.5 }, {files,topFiles:26}, { files:[{ name:"page.md",text:"" }] },
    { files:[{ name:"x.md",text:"binary\0content" }] }, { files:[{ name:"x.md",text:2 }] },
    { files:[{ name:"x.md",text:"private data",rel:"../../x.md" }] },
    ...invalidNames.map(name => ({ files:[{name,text:"private data"}] })),
  ]) {
    const res=await submit("scan-project",input);
    assert.equal(res.status,400);
    assert.doesNotMatch(await res.text(),/private data/);
  }
  for (const malformed of ["{",new Uint8Array([0xff,0xfe])])
    assert.equal((await submit("scan-project",malformed)).status,400);
});

test("budgets are independent for file count, UTF-8 content and raw request bytes", async () => {
  const many = (n,text) => ({files:Array.from({length:n}, (_,i)=>({name:"page"+i+".md",text}))});
  for (const input of [many(26,"fine"),many(1,"é".repeat(16385)),many(5,"　".repeat(9000))])
    assert.equal((await submit("scan-project",input)).status,413);
  assert.equal((await submit("scan-project",many(1,"é".repeat(16384)))).status,200);
  for (const endpoint of ["scan-project","mcp"]) {
    assert.equal((await submit(endpoint,"é".repeat(500001))).status,413);
    assert.equal((await submit(endpoint,{},{"content-length":"1000001"})).status,413);
  }
});

test("a supplied HTML URL is analyzed only as text and no external resource is fetched", async t => {
  const old = globalThis.fetch;
  t.after(()=>{globalThis.fetch=old});
  let calls = 0;
  globalThis.fetch=async()=>{calls++;throw new Error("unexpected network access")};
  const res=await submit("scan-project",{files:[{
    name:"src/page.html", text:'<main><a href="https://example.invalid/">Example</a></main>',
  }]});
  assert.equal(res.status,200);
  assert.equal(calls,0);
});

test("judge recomputes scores from supplied files and rejects client verdicts", async () => {
  const input = {files, mode:"audit"};
  const res = await submit("judge", input);
  assert.equal(res.status,200);
  const report = await res.json();
  assert.deepEqual(report.input,{type:"project",dir:"inline",filesScanned:4});
  const rpcRes = await submit("mcp", {jsonrpc:"2.0",id:11,method:"tools/call",
    params:{name:"judge",arguments:input}});
  const response = await rpcRes.json();
  assert.deepEqual(response.result.structuredContent,report);
  const listing = (await rpc("tools/list")).result.tools.find(tool=>tool.name==="judge");
  assert.ok(listing.inputSchema.properties.files);
  assert.equal(listing.inputSchema.properties.dir,undefined);
  for(const mixed of [{text:"do both"}, {project:"."}, {verdict:"PASS"}, {mode:42}])
    assert.equal((await submit("judge", {...input,...mixed})).status,400);
});
