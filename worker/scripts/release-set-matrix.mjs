// Fixed observations only. No browser, network, account or customer evidence.
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { reconcile } from "../src/delivery/release-set.ts";
import { recipientCheck } from "../src/delivery/recipient.ts";

const timestamp = 1800000000000;
const variants = ["same", "absent", "different", "other-list", "late", "extra"];

export function exampleSet(forms = 3) {
  const release = "sample",
    destination = "test-list";
  const records = Array.from({ length: forms * 2 }, (_, i) => ({
    trace: (i + 1).toString(16).padStart(32, "0"),
    id: "R" + (i + 1), release, destination,
    created: timestamp - 20000, expires: timestamp + 150000, mapping: "matched",
  }));
  // Independently build the bytes produced by verification.receipts.
  const attempts = records.map(({ trace, id, created, expires, mapping }) => ({
    trace, armedAt: timestamp - 30000, observedAt: timestamp - 10000,
    digest: createHash("sha256").update(JSON.stringify(["pair/2", trace, [[id, destination, release, created, expires, mapping]]])).digest("hex"),
  }));
  const request = { attempts, release, destination, asOf: timestamp - 5000, validUntil: timestamp + 60000 };
  return { request, records, now: timestamp };
}

export function vary(row, key) {
  switch (key) {
    case "same": return [row];
    case "absent": return [];
    case "recipient": return [{ ...row, mapping: "different" }];
    case "unverified": return [{ ...row, mapping: "unverified" }];
    case "inside": return [{ ...row, created: row.created + 1 }];
    case "different": return [{ ...row, id: "New-" + row.id }];
    case "other-list": return [{ ...row, destination: "other" }];
    case "late": return [{ ...row, created: timestamp - 3000 }];
    case "extra": return [row, { ...row, id: "Copy-" + row.id }];
    default: throw new Error("Unknown invented change.");
  }
}

// Independent full comparison using the baseline records themselves, an
// option for an agency that can securely retain all six original identifiers.
function originalRows(before, after) {
  return before.length === after.length && before.every(row =>
    after.some(r => r.trace === row.trace && row.id === r.id && r.release === row.release &&
      r.destination === row.destination && r.created === row.created &&
      r.expires === row.expires && r.mapping === row.mapping));
}

export async function matrix() {
  const totals = {
    combinations: 0, unchanged: 0, altered: 0, visibleWithSameTotal: 0,
    visibleWithSameCountsPerAttempt: 0, fullComparisonMisses: 0, reconciliationMisses: 0,
    alignedReorderings: 0, deniedReusedRecords: 0, heldIncomplete: 0,
  };
  for (const forms of [1, 2, 3]) {
    const { request, records, now } = exampleSet(forms);
    const count = records.length;
    for (let i = 0; i < variants.length ** count; i++) {
      const keys = records.map((_, pos) => variants[Math.floor(i / variants.length ** pos) % variants.length]);
      const rows = records.flatMap((r, pos) => vary(r, keys[pos]));
      const original = keys.every(k => k === "same");
      const result = await reconcile(request, rows.slice(0, 7), rows.length < 7, now);
      totals.combinations++;
      if (original) totals.unchanged++;
      else {
        totals.altered++;
        if (rows.length === count) totals.visibleWithSameTotal++;
        if (records.every(r => rows.filter(x => x.trace === r.trace && x.release === r.release &&
            x.destination === r.destination).length === 1)) totals.visibleWithSameCountsPerAttempt++;
      }
      if (originalRows(records, rows) !== original) totals.fullComparisonMisses++;
      if ((result === "aligned") !== original) totals.reconciliationMisses++;
    }
    // These controls are intentionally separate from the Cartesian sweep.
    for (const order of permutations(records)) {
      if (await reconcile(request, order, true, now) !== "aligned") throw Error("Unstable ordering.");
      totals.alignedReorderings++;
    }
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const rows = records.map((row, n) => n === j ? { ...row, id: records[i].id } : row);
        if (await reconcile(request, rows, true, now) !== "shared") throw Error("Repeated id not held.");
        totals.deniedReusedRecords++;
      }
    }
    if (await reconcile(request, records, false, now) !== "incomplete") throw Error("Partial response.");
    totals.heldIncomplete++;
  }
  return totals;
}

// Keep every record identifier, timestamp, trace and list correct. Only the
// saved synthetic address changes. The control compares the actual values,
// rather than using our classification to decide its expected outcome.
export async function recipientMatrix() {
  const totals = { arrangements: 0, correct: 0, switched: 0, stopped: 0,
    stoppedByIdsOnly: 0, stoppedByDirectComparison: 0, missingEvidenceHeld: 0, timeEditsHeld: 0 };
  for (const forms of [1, 2, 3]) {
    const { request, records, now } = exampleSet(forms);
    const original = records.map(r => r.trace);
    for (const order of permutations(original)) {
      const rows = records.map((r, i) => ({ ...r, mapping: recipientCheck(r.trace, order[i]) }));
      const switched = original.some((v, i) => v !== order[i]);
      const state = await reconcile(request, rows, true, now);
      totals.arrangements++;
      if (switched) totals.switched++;
      else totals.correct++;
      const asEntered = new Map(records.map(r => [r.id, r.trace]));
      if (rows.some((r,i) => asEntered.get(r.id) !== order[i])) totals.stoppedByDirectComparison++;
      if (rows.some((r,i) => r.id !== records[i].id || r.trace !== original[i])) totals.stoppedByIdsOnly++;
      if (state === "recipient") totals.stopped++;
      if (state !== (switched ? "recipient" : "aligned")) throw Error("Unexpected mapping verdict");
    }
    for (const [i] of records.entries()) {
      for (const [change, outcome] of [
        [{ mapping: "unverified" }, "unverified"],
        [{ created: records[i].created + 1 }, "changed"],
        [{ expires: records[i].expires - 1 }, "changed"],
      ]) {
        const rows = records.map((r, j) => i === j ? { ...r, ...change } : r);
        if (await reconcile(request, rows, true, now) !== outcome) throw Error("Missing evidence or edit passed");
        if (outcome === "changed") totals.timeEditsHeld++;
        else totals.missingEvidenceHeld++;
      }
    }
  }
  return totals;
}

function* permutations(rest, prefix = []) {
  if (!rest.length) yield prefix;
  for (const [i, next] of rest.entries())
    yield* permutations(rest.filter((_, j) => i !== j), [...prefix, next]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(process.argv.includes("--recipients") ? await recipientMatrix() : await matrix(), null, 2));
