import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// Fixed public files only. Pull the declaration from the exact checkout at
// build time so this guide can point back to the version the owner opened.
const topics = [
  [
    "What checks a signup repair?",
    "signup form test result proof pass evidence review",
    "The workspace checks the saved test results together and checks the latest history again before relying on them.",
    "worker/src/workspace/receipts.ts",
    "export async function summarize(",
  ],
  [
    "How much AI can run?",
    "price budget cost usage credits prompts AI allowance limit daily",
    "All company drafts and the Studio use the same daily limit. An unsuccessful AI response can still count.",
    "worker/src/workspace/assistant.ts",
    "const maximum = ",
  ],
  [
    "What leaves my workspace?",
    "export data download copy jobs archive records access",
    "Only an owner in preparation mode can export one company. The export checks individual jobs before writing a file.",
    "worker/src/workspace/export.ts",
    "export async function companyCopy(",
  ],
  [
    "Where does a test payment go?",
    "billing checkout test dodo sale amount card price order subscription paid",
    "The dashboard checks the recurring plan twice, then asks the company service for a test address. No buyer details are required.",
    "dashboard/lib/test-checkout.ts",
    "export async function checkoutSession(",
  ],
  [
    "What if two receipts arrive?",
    "duplicate delivery retry refund ledger missing late payment",
    "The local test compares the provider entries with the shop records. A mismatch means the shop needs to check before continuing.",
    "dashboard/lib/checkout-copy.ts",
    "export function reconcile(",
  ],
  [
    "Can a later change go live?",
    "approval deploy update publish version tests latest automatic main branch CI",
    "The publisher checks the approved GitHub revision again and requires all three jobs to have succeeded on that version.",
    "verification/publish/source.py",
    "def check_ci(",
  ],
  [
    "What if an update fails?",
    "restore revert rollback recover deployment release undo bad site",
    "After a switch fails, recovery works backwards. It stops at a changed site or unexpected settings and flags it for review.",
    "verification/publish/engine.py",
    "def _recover(",
  ],
  [
    "How do we know it went live?",
    "public check launch asset online live release traffic website publish",
    "The publisher compares the files on the actual host with the new build. Private dashboard routes have separate access checks.",
    "verification/publish/proof.py",
    "def check_site(",
  ],
];
export function sourceGuide() {
  return topics.map(([title, tags, answer, file, starts]) => {
    const lines = readFileSync(new URL("../" + file, import.meta.url), "utf8").split(/\r?\n/);
    const matched = lines.flatMap((line, i) => (line.trimStart().startsWith(starts) ? [i] : []));
    if (matched.length !== 1) throw new Error("Update the owner guide for " + file);
    const i = matched[0];
    return {
      title,
      tags,
      answer,
      file,
      line: i + 1,
      source: lines
        .slice(i, i + 3)
        .join("\n")
        .trim(),
    };
  });
}

// The source reader is pinned to the public files used in this build. It
// cannot be pointed at a different repository, branch, URL or local folder.
export function sourceIndex() {
  const files = new Set([
    ...topics.map((item) => item[3]),
    "marketing/public/practice.js",
    "marketing/src/shop.js",
    "workspace/public/decisions.js",
    "workspace/public/goals.js",
    "dashboard/lib/studio.ts",
    "dashboard/lib/release-record.ts",
    "worker/src/workspace/model.ts",
    "worker/src/workspace/policy.ts",
    "verification/publish/cloud.py",
  ]);
  return Array.from(files, (file) => {
    const bytes = readFileSync(new URL("../" + file, import.meta.url));
    if (bytes.length > 96000 || !/^[a-zA-Z0-9_/-]+\.(ts|py|js)$/.test(file))
      throw Error("Review source file selection");
    return { file, hash: createHash("sha256").update(bytes).digest("hex") };
  });
}
