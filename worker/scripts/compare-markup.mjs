// Optional, offline-only adapter to the sibling checker. Fail closed on any
// network request. A pasted-HTML result is never evidence of a submission.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.argv[2];
globalThis.fetch = async () => { throw new Error("Network disabled in benchmark"); };
const { runScan } = await import(pathToFileURL(join(root, "src/scan_pipeline.js")).href);
const { updateMonitorRecord } = await import(pathToFileURL(join(root, "src/monitor.js")).href);
const offline = { planLevel: async () => 0, kvGet: async () => null, kvPut: async () => {} };
const results = {};
for (const [name, html] of Object.entries(JSON.parse(readFileSync(0, "utf8")))) {
  const { result } = await runScan({}, offline, { html, origin: "https://offline.invalid", ip: "127.0.0.1" });
  if (result.rendered || !Number.isFinite(result.score)) throw new Error("Expected a static score");
  results[name] = { score: result.score, rules: result.issues.map(i => i.rule),
    scoreDropped: updateMonitorRecord({last_score: results.control?.score ?? result.score}, result.score).scoreDropped };
}
process.stdout.write(JSON.stringify(results));
