import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { receiptMatrix } from "../scripts/receipt-matrix.mjs";

test("every reachable sequence through three readings agrees with the independent decision table", () => {
  const result = receiptMatrix();
  assert.deepEqual(result, {
    awaitingReview: 2183, afterReview: 888, ready: 108, held: 199, blocked: 1900,
    reopened: 864, staleReadWouldPass: 224, disagreements: 0,
  });
  const count = result.awaitingReview + result.afterReview;
  assert.equal(count, result.ready + result.held + result.blocked + result.reopened);
  const page = readFileSync(new URL("../../marketing/public/benchmark.html",import.meta.url),"utf8");
  assert.ok(page.includes(count.toLocaleString("en-US") + " sequences"));
  assert.ok(page.includes(result.afterReview + " checks after"));
  assert.ok(page.includes(result.staleReadWouldPass + " of these decisions"));
});
