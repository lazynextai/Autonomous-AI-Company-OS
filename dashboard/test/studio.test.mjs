import test from "node:test";
import { strict as assert } from "node:assert";
import {
  empty,
  samples,
  example,
  buildAll,
  projectFile,
  readProject,
  campaign,
  validDraft,
  validEdition,
  workspaceBrief,
  pageFile,
  handover,
  companyFigures,
  answerCompany,
  figuresFile,
  references,
  changes,
  cents,
} from "../lib/studio.ts";
import { createHash } from "node:crypto";
import { sourceGuide } from "../source-guide.mjs";
import { fullVersion, releaseRecord } from "../lib/release-record.ts";
import { checkTotal } from "../lib/test-checkout.ts";

const cost = { day: 1, amount: 1275, visits: 100, orders: 4, channel: "Search" };
const entry = { ...empty(example), edits: { Email: "Our edited test email." }, rows: [cost] };
test("studio delivers six reviewable drafts for each example and a restricted workspace request", () => {
  for (const d of Object.values(samples)) {
    const e = empty(d),
      parts = buildAll(e);
    assert.deepEqual(Object.keys(parts), ["Page", "Email", "Social", "Support", "Budget", "Review"]);
    assert.ok(Object.values(parts).every((x) => typeof x === "string" && x.length >= 45));
    const pack = handover(d, 1, parts);
    for (const value of Object.values(parts)) assert.ok(pack.includes(value));
    const req = JSON.parse(workspaceBrief(d));
    assert.deepEqual(Object.keys(req), ["format", "brief"]);
    assert.equal(req.format, "ln-studio-request/1");
    assert.deepEqual(Object.keys(req.brief).sort(), ["kind", "request", "success", "title"]);
    assert.equal(req.brief.kind, "change");
    assert.ok(req.brief.request.includes(d.detail));
    assert.ok(req.brief.request.length <= 1500 && req.brief.success.length <= 700);
  }
  assert.equal(buildAll(entry).Email, entry.edits.Email);
  assert.deepEqual(changes(entry, empty(example)), ["Email", "campaign log"]);
});

test("project files carry versions without access, scheduled work or decisions", () => {
  const all = [entry, empty(samples.offer)];
  assert.deepEqual(readProject(projectFile(all)), all);
  assert.throws(() => projectFile([]));
  assert.throws(() => projectFile(Array(31).fill(entry)));
  for (const d of [
    null,
    "x",
    [],
    { ...example, brand: "field\nnotes" },
    { ...example, kind: "__proto__" },
    { ...example, headline: "https://example.invalid" },
    { ...example, brief: "api_key=not-a-real-key" },
    { ...example, headline: "practice@example.invalid" },
    { ...example, brand: "\u202erisk" },
    { ...example, palette: "toString" },
    { ...example, days: 91 },
    { ...example, daily: Number.NaN },
    { ...example, approved: true },
  ])
    assert.ok(!validDraft(d));
  for (const v of [
    null,
    { ...entry, edits: { Support: "" } },
    { ...entry, edits: { Email: "a@b.example" } },
    { ...entry, edits: { Budget: "Unlimited" } },
    { ...entry, rows: [{ ...cost, approved: true }] },
    { ...entry, send: true },
  ]) {
    assert.equal(validEdition(v), false);
    assert.throws(() => readProject(JSON.stringify({ format: "ln-studio/1", revisions: [v] })));
  }
  for (const v of [
    { format: "ln-studio/1", revisions: all, approve: true },
    JSON.parse(workspaceBrief(example)),
    { format: "other", revisions: all },
  ]) {
    assert.throws(() => readProject(JSON.stringify(v)));
  }
  const html = pageFile({
    ...example,
    brand: "<b>Sample</b>",
    headline: "</title><script>example()</script>",
  });
  assert.doesNotMatch(html, /<(?:script|form|iframe|a|img|b)\b/i);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /<details>/);
});

test("activity in two channels shares a cap and a zero spend plan can be used", () => {
  const both = [cost, { ...cost, amount: 525, channel: "Social" }];
  assert.deepEqual(campaign(example, both), {
    total: 1800,
    remaining: 7200,
    visits: 200,
    orders: 8,
    conversion: "4.0%",
    cost: "$2.25",
  });
  assert.throws(() => campaign(example, [...both, { ...cost, amount: 1 }]), /0\.01/);
  assert.equal(campaign(example, [...both, { ...cost, day: 2 }]).total, 3075);
  const zero = campaign({ ...example, daily: 0 }, [{ ...cost, amount: 0, orders: 0 }]);
  assert.equal(zero.cost, "Unknown");
  for (const patch of [
    { amount: NaN },
    { amount: -1 },
    { amount: 0.3 },
    { amount: 1801 },
    { day: 0 },
    { day: 6 },
    { orders: 101 },
    { orders: -1 },
    { channel: "Other" },
  ])
    assert.throws(() => campaign(example, [{ ...cost, ...patch }]));
  for (const s of ["", "-1", "Infinity", "2e3", "000.2", "1.235"]) assert.equal(cents(s), -1);
  assert.equal(cents("0.01"), 1);
});

test("a hosted total distinguishes a local conversion, price difference and addition error", () => {
  const row = ["1025.10", "103.90", "29.50", "1099.50"];
  assert.deepEqual(checkTotal(row, "Scale", "INR"), { expected: 109950, difference: 0, catalogue: null });
  assert.equal(checkTotal(["49.00", "0.00", "5", "44.01"], "Team", "USD").difference, 1);
  assert.equal(checkTotal(["49", "0", "0", "49"], "Scale", "USD").catalogue, false);
  assert.equal(checkTotal(["199", "0", "0", "199"], "Scale", "USD").catalogue, true);
  for (const values of [
    [],
    ["10", "0", "11", "5"],
    ["", "", "", ""],
    ["49", "0", "0", "49.001"],
    ["1e3", "0", "0", "1000"],
  ])
    assert.equal(checkTotal(values, "Team", "USD"), null);
  assert.equal(checkTotal(row, "Review", "USD"), null);
});

test("company figures verify a consistent saved export before extracting totals", async () => {
  const job = {
    id: "LN-" + "a".repeat(32),
    stage: "review",
    minutes: 13,
    cents: 205,
    brief: { request: "invented text" },
  };
  const file = (records) => {
    const archive = { format: "lazynext-company/1", space: {}, records };
    const checksum = createHash("sha256").update(JSON.stringify(archive)).digest("hex");
    return JSON.stringify({ archive, checksum });
  };
  const data = await companyFigures(
    file([
      job,
      { ...job, id: "LN-" + "b".repeat(32), minutes: 15, cents: 270, stage: "accepted" },
      { ...job, id: "LN-" + "c".repeat(32), stage: "cancelled" },
    ]),
  );
  assert.match(answerCompany(data, "What did jobs in review cost?"), /\$2\.05/);
  assert.match(answerCompany(data, "How many open jobs?"), /1 job /);
  assert.match(answerCompany(data, "Total spend?"), /\$6.80/);
  assert.match(answerCompany(data, "What is the average time per accepted job?"), /15\.0 minutes/);
  assert.match(answerCompany(data, "What was our revenue?"), /no sales/);
  assert.match(answerCompany(data, "What did we spend today?"), /Try a job/);
  assert.match(answerCompany(data, "Time in review and work?"), /one stage/);
  assert.match(figuresFile(data), /review,1,13,2.05/);
  assert.doesNotMatch(figuresFile(data), /invented|LN-/);
  assert.deepEqual(await companyFigures(file([job])), {
    jobs: 1,
    minutes: 13,
    cents: 205,
    stages: { review: 1 },
    totals: { review: { jobs: 1, cents: 205, minutes: 13 } },
  });
  for (const text of [
    file([job, job]),
    file([job]).replace("205", "206"),
    file([{ ...job, minutes: -1 }]),
    file([{ ...job, stage: "__proto__" }]),
    "{}",
  ])
    await assert.rejects(() => companyFigures(text));
});

test("question links come from a small public source list and search accepts web links only", () => {
  const topics = sourceGuide();
  assert.ok(topics.length >= 8);
  for (const topic of topics) {
    assert.match(topic.file, /^(verification|worker|dashboard)\/[a-z0-9/-]+\.(?:ts|py)$/);
    assert.ok(topic.source.length < 600 && topic.line > 0);
    assert.doesNotMatch(topic.source, /https?:\/\/|Bearer |\/Users\//i);
  }
  const results = [
    "file:///etc/passwd",
    "http://host.invalid",
    "javascript:alert('x')",
    "https://private@host.invalid",
    "https://127.0.0.1/path",
    "https://www.example.invalid/a",
    "https://www.example.invalid/a",
  ].map((url) => ({ url, title: "one", snippet: "two" }));
  assert.deepEqual(references({ results }), [results[5]]);
});

test("a dashboard release record needs every site, distinct versions, evidence and ordered steps", () => {
  const v = {
    revision: "a".repeat(40),
    format: "ln-release/1",
    approved: true,
    status: "verified",
    sites: ["dashboard"],
    attempted: ["dashboard"],
    files: { dashboard: 5 },
    versions: {
      dashboard: {
        before: "00000000-0000-0000-0000-000000000001",
        next: "00000000-0000-0000-0000-000000000002",
      },
    },
    events: ["checking", "uploading", "publishing", "verifying", "verified"].map((step, i) => ({
      step,
      site: i > 0 && i < 4 ? "dashboard" : null,
      at: new Date(i * 10000).toISOString(),
    })),
  };
  assert.ok(fullVersion(v.revision));
  assert.equal(releaseRecord(JSON.stringify(v)).sites[0].files, 5);
  for (const patch of [
    { approved: false },
    { status: "restored" },
    { sites: ["other"] },
    { revision: "short" },
    { attempted: [] },
    { files: { dashboard: 0 } },
    { versions: {} },
    { events: v.events.slice(1) },
    { events: [...v.events.slice(0, 3), v.events[4]] },
    { versions: { dashboard: { before: v.versions.dashboard.before, next: v.versions.dashboard.before } } },
  ])
    assert.throws(() => releaseRecord(JSON.stringify({ ...v, ...patch })));
  assert.equal(
    releaseRecord(
      JSON.stringify({
        ...v,
        events: [v.events[0], { ...v.events[4], step: "rehearsed" }],
        approved: false,
        attempted: [],
        status: "rehearsed",
      }),
    ).dashboard,
    false,
  );
});
