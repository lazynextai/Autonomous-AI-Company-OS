// Doc-gutting guard regression. The shipped retainedLineFraction source is
// lifted out of src/index.ts and exercised directly (no drift between test
// and implementation), plus the call-site wiring is asserted: the guard must
// run inside executeTask before verifyArtifact. The obsolete bootstrap
// must never return. A rewrite keeping under half of an
// existing file's lines is destruction — a fleet task replaced the measured
// perf baseline with generic prose (PR closed unmerged) while byte length
// stayed similar, so this checks retained lines, not size.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { buildSync } from "esbuild";
import { transpile } from "./helpers/transpile.mjs";

const src = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../src/index.ts"),
  "utf8",
);

const impl = src.match(/function retainedLineFraction[\s\S]*?\n}/);
assert.ok(impl, "retainedLineFraction not found in src/index.ts");
const retainedLineFraction = new Function(
  impl[0].replace(/: string/g, "").replace(/\): number \{/, ") {") +
    "; return retainedLineFraction;",
)();

const doc = Array.from(
  { length: 80 },
  (_, i) => `measured baseline fact ${i}: p50=${i}ms`,
).join("\n");

test("append retains all lines", () => {
  assert.equal(retainedLineFraction(doc, doc + "\nnew tail"), 1);
});

test("small in-place edit keeps most lines", () => {
  const lines = doc.split("\n");
  lines[5] = "corrected fact: p50=999ms";
  assert.ok(retainedLineFraction(doc, lines.join("\n")) >= 0.5);
});

test("generic-prose gutting scores near zero", () => {
  assert.ok(
    retainedLineFraction(doc, "generic Cloudflare advice, no measured data") <
      0.5,
  );
});

test("guard runs in executeTask before verification", () => {
  const gate = src.indexOf(
    "prev.length >= 800 && retainedLineFraction(prev, content) < 0.5",
  );
  assert.ok(gate > 0, "executeTask gutting guard missing");
  const verify = src.indexOf(
    "verifyArtifact(env, brain, task, path, content)",
    gate,
  );
  assert.ok(verify > gate, "gutting guard must precede verifyArtifact");
});

const maintenance = buildSync({
  entryPoints: [fileURLToPath(new URL("../src/maintenance.ts", import.meta.url))],
  bundle: true, write: false, format: "cjs", platform: "node",
});
const scope = { exports: {} };
new Function("module", maintenance.outputFiles[0].text)(scope);
const { maintenanceTarget } = scope.exports;

test("a missing target never creates a company, replaces records or publishes files", async () => {
  assert.doesNotMatch(src, /bootstrapRepo|pickProduct\(|deployProduct\(|ensureSite\(|bootstrap: add|\/user\/repos/);
  const tick = src.slice(src.indexOf("async function agentTick"), src.indexOf("function safeJson"));
  const agentTick = new Function("maintenanceTarget", transpile(tick) + "\nreturn agentTick")(maintenanceTarget);
  for (const row of [null, {}, {product_name: "Different"}, {product_name: "Accessibility Checker", live_urls: "{"},
    {product_name: "Accessibility Checker", live_urls: JSON.stringify({repo: "https://github.com/other-owner/accessibility-checker"})}]) {
    const sqls = [];
    const db = { prepare(sql) { sqls.push(sql); return { first: async () => row }; } };
    const result = await agentTick({ DB: db, AI: {} }, {});
    assert.deepEqual(sqls, ["SELECT * FROM company_brain LIMIT 1"]);
    assert.equal(result.phase, "held");
  }
});

test("only the existing helper can receive maintenance, even with an old repository name", () => {
  const existing = {repo: "https://github.com/lazynextai/accessibility-checker"};
  const choose = (repo, name="Accessibility Checker") => maintenanceTarget({
    product_name: name, live_urls: JSON.stringify({repo, api: "ignored", site: "ignored"}),
  });
  for (const org of ["lazynextai", "Lazynext-AI", "Lazynext-Platform"])
    assert.deepEqual(choose("https://github.com/" + org + "/accessibility-checker.git"), existing);
  assert.equal(choose(existing.repo, "Other"), null);
  for (const repo of [existing.repo + "/else", existing.repo + "?other", 42, "", null])
    assert.equal(choose(repo), null);
});
