import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { matrix } from "../../worker/scripts/release-set-matrix.mjs";
import { situations, scenarioMarkup } from "../src/handover.mjs";

const read = name => readFileSync(new URL("../public/" + name, import.meta.url), "utf8");
test("all seven practice calls come from the release-set comparison and carry no private inputs", () => {
  assert.deepEqual(situations.map(s=>s.state),
    ["duplicate","aligned","missing","changed","timing","misrouted","incomplete"]);
  assert.deepEqual(situations.filter(s=>s.total==="6").map(s=>s.decision),
    ["stop","review","stop","stop","stop"]);
  assert.equal(situations[0].attempts.filter(a=>a.changed).length,2);
  assert.ok(read("handover.html").includes(scenarioMarkup()));
  assert.doesNotMatch(scenarioMarkup(), /[a-f0-9]{24}|@|https?:|127\.0\.0\.1|password|token|credential/i);
  assert.doesNotMatch(read("handover.js"), /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|localStorage|sessionStorage|document\.cookie|innerHTML|window\.location/);
});
test("the public record carries the reproducible count and the strong control result", async () => {
  const totals = await matrix();
  assert.deepEqual(JSON.parse(read("handover-results.json")),totals);
  for (const n of [totals.combinations,totals.altered,totals.visibleWithSameTotal,totals.visibleWithSameCountsPerAttempt])
    assert.ok(read("benchmark.html").includes(n.toLocaleString("en-US")));
  assert.match(read("benchmark.html"), /separate direct comparison/);
  assert.equal(totals.fullComparisonMisses,0);
});

test("the approved reading can repeat and needs separate permission", () => {
  for (const name of ["pricing.html","pilot.html","docs.html","privacy.html","terms.html","legal.html","brief.js"]) {
    const text = read(name);
    assert.match(text, /repeat/i, name);
    assert.match(text, /separat(e|ely)/i, name);
    assert.match(text, /refresh/i, name);
    assert.doesNotMatch(text, /recheckRef|allowRepeatedReads|fixture-rechecks/);
  }
  assert.match(read("brief.js"), /Get separate approval for repeat checks/);
  assert.doesNotMatch(read("pricing.html"), /permission, one reading/);
});
