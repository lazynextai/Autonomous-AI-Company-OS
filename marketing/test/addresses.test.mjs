import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { recipientMatrix } from "../../worker/scripts/release-set-matrix.mjs";
import { addressMarkup, outcomes } from "../src/addresses.mjs";

const read = path => readFileSync(new URL("../public/" + path, import.meta.url), "utf8");
test("a known mismatch takes priority over a gap anywhere in the set", async () => {
  let cases = 0;
  for (const n of [1,2,3]) {
    const table = await outcomes(n);
    assert.equal(table.length, 3 ** (n * 2));
    for (const [position, code] of [...table].entries()) {
      const digits = position.toString(3);
      assert.equal(code, digits.includes("1") ? "X" : digits.includes("2") ? "U" : "A");
      cases++;
    }
  }
  assert.equal(cases, 819);
});
test("published address results and the invented exercise can be reproduced", async () => {
  const totals = await recipientMatrix();
  assert.deepEqual(JSON.parse(read("recipient-results.json")), totals);
  assert.equal(totals.stopped, totals.switched);
  assert.equal(totals.stoppedByDirectComparison, totals.switched);
  assert.equal(totals.stoppedByIdsOnly, 0);
  for (const n of [totals.arrangements, totals.stopped, totals.timeEditsHeld])
    assert.ok(read("benchmark.html").includes(String(n)));
  assert.ok(read("handover.html").includes(addressMarkup()));
  assert.doesNotMatch(addressMarkup(), /[a-f0-9]{24}|@|https?:|127\.0\.0\.1|password|token|credential|<input|<form/i);
  assert.match(read("index.html"), /href="\/handover#address-check"/);
});
