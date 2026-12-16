#!/usr/bin/env node
// Keep the original command for existing CI callers. The worker now exports
// editorial drafts. Loading the real export also covers quoted HTML, brackets
// and multiline strings without attempting to parse TypeScript with a regex.
import { loadModule } from "../worker/test/helpers/lift.mjs";
import { copygate } from "../worker/test/helpers/copygate.mjs";

function checkDrafts() {
  const { EDUCATION_DRAFTS: drafts } = loadModule("services.ts", {}, ["EDUCATION_DRAFTS"]);
  if (!Array.isArray(drafts) || !drafts.length) throw new Error("No educational drafts found");
  let failed = 0;
  for (const [idx, draft] of drafts.entries()) {
    const label = `Draft ${idx + 1}`;
    if (typeof draft?.subject !== "string" || !draft.subject.trim() || typeof draft.html !== "string") {
      throw new Error(`${label} must contain a subject and HTML`);
    }
    const body = draft.html.replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/gi, " ").replace(/\s+/g, " ").trim();
    if (!body) throw new Error(`${label} has no readable text`);
    const findings = copygate.lintCopy(`${draft.subject}\n${body}`);
    const blocked = copygate.blockingFindings(findings);
    if (blocked.length) failed++;
    const ids = [...new Set(findings.map(f => f.rule_id))];
    console.log(label, blocked.length ? "BLOCKED" : "ok", ids.join(", "));
  }
  console.log(`${drafts.length} editorial drafts checked, ${failed} blocked.`);
  return failed ? 1 : 0;
}

try {
  process.exitCode = checkDrafts();
} catch (err) {
  console.error("Copy check failed to run", err.message);
  process.exitCode = 2;
}
