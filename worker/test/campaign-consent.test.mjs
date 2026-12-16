// A waitlist is not a campaign audience. Keep operator consent and opt-out handling distinct.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import ts from "typescript";

const src = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../src/services.ts"),
  "utf8",
);
const indexSrc = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../src/index.ts"),
  "utf8",
);
const migration = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../../db/migrations/013_campaign_consent.sql"),
  "utf8",
);

const grab = (re) => {
  const m = src.match(re);
  assert.ok(m, `lift target not found in src/services.ts: ${re}`);
  return m[0].replace(/^export /, "");
};

// Lift the footer together with its dependencies, in dependency order, into
// one scope. Type annotations are erased by transpileModule.
const parts = [
  grab(/export async function unsubSig[\s\S]*?\n\}/),
  grab(/export async function unsubUrl[\s\S]*?\n\}/),
  grab(/const CONSENT_LINE[\s\S]*?\n\};/),
  grab(/export async function marketingFooter[\s\S]*?\n\}/),
  grab(/export function campaignConsentBasis[\s\S]*?\n\}/),
].map((s) =>
  ts.transpileModule(s, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText,
).join("\n");
const lifted = new Function(`${parts}; return { marketingFooter, campaignConsentBasis, unsubUrl };`)();

const EMAIL = "someone@example.com";
const ADDR = "NO. 472/7 BALAJI ARCADE, Bengaluru 560095, India";
const envWithAddr = {
  API_TOKEN: "test-secret",
  COMPANY_ADDRESS: ADDR,
  EPHEMERAL: { get: async () => null },
};
const envNoAddr = {
  API_TOKEN: "test-secret",
  COMPANY_ADDRESS: undefined,
  EPHEMERAL: { get: async () => null },
};

test("opt_in footer makes no claim about checkout, a discount or a particular account", async () => {
  const url = await lifted.unsubUrl(envWithAddr, EMAIL);
  const expected = `<hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0 12px">` +
    `<p style="font-size:12px;color:#64748b;line-height:1.5">You requested product updates. ` +
    `<a href="${url}">Unsubscribe</a> at any time.<br>Lazynext · ${ADDR}</p>`;
  const got = await lifted.marketingFooter(envWithAddr, EMAIL);
  assert.equal(got, expected);
  // Explicitly: the opt_in sentence must not leak the prospect wording.
  assert.ok(!got.includes("published on your company's website"));
});

test("opt_in is the default when no basis is passed", async () => {
  const got = await lifted.marketingFooter(envNoAddr, EMAIL);
  assert.ok(got.includes("You requested product updates."));
  assert.ok(!got.includes("Lazynext · ")); // no address configured -> no block
});

test("prospect footer states the real source, keeps unsubscribe and postal address", async () => {
  const url = await lifted.unsubUrl(envWithAddr, EMAIL);
  const got = await lifted.marketingFooter(envWithAddr, EMAIL, "prospect");
  // Accurate source line — factual, no consent claim, no urgency.
  assert.ok(got.includes("This is a business inquiry."));
  assert.ok(got.includes("your business email is published on your company's website"));
  // Same opt-out affordance and same legal postal block as opt_in.
  assert.ok(got.includes(`<a href="${url}">Unsubscribe</a>`));
  assert.ok(got.includes(`Lazynext · ${ADDR}`));
  // It must NOT claim they signed up or that a discount was promised.
  assert.ok(!got.includes("signed up at Accessibility Checker"));
  assert.ok(!got.includes("discount code"));
});

test("campaignConsentBasis selects prospect only when set, else opt_in", () => {
  assert.equal(lifted.campaignConsentBasis({ consent_basis: "prospect" }), "prospect");
  assert.equal(lifted.campaignConsentBasis({ consent_basis: "Prospect " }), "prospect");
  assert.equal(lifted.campaignConsentBasis({ consent_basis: "opt_in" }), "opt_in");
  assert.equal(lifted.campaignConsentBasis({}), "opt_in");
  assert.equal(lifted.campaignConsentBasis({ consent_basis: null }), "opt_in");
  assert.equal(lifted.campaignConsentBasis(null), "opt_in");
  assert.equal(lifted.campaignConsentBasis({ consent_basis: "everything" }), "opt_in");
});

test("send loop passes the persisted consent_basis to the footer", () => {
  assert.match(src, /const consentBasis = campaignConsentBasis\(camp\);/);
  assert.match(src, /marketingFooter\(env, c\.email, consentBasis\)/);
  assert.match(src, /consent_basis: consentBasis/); // echoed in the send response
});

test("a request for information does not grant a marketing subscription", async () => {
  const { loadModule } = await import("./helpers/lift.mjs");
  const { enrollLead } = loadModule("services.ts", {}, ["enrollLead"]);
  const writes = [];
  const env = {
    EPHEMERAL: { get: async () => null },
    DB: { prepare(sql) { return { bind(...params) { return { run() { writes.push({ sql, params }); } }; } }; } },
  };
  const result = await enrollLead(env, "TEST@example.invalid", "form");
  assert.deepEqual(result, { ok: true, brevo: false, seq_sent: false });
  assert.equal(writes.length, 1);
  assert.match(writes[0].sql, /^INSERT OR IGNORE INTO waitlist/);
  assert.deepEqual(writes[0].params, ["test@example.invalid", "form"]);
  env.EPHEMERAL.get = async () => "1";
  assert.equal((await enrollLead(env, "suppressed@example.invalid")).suppressed, true);
  assert.equal(writes.length, 1);
  assert.doesNotMatch(indexSrc, /advanceLeadSequence|trial:reminder/);
  const publicApi = readFileSync(new URL("../src/public_api.ts", import.meta.url), "utf8");
  assert.doesNotMatch(publicApi, /enrollLead|brevoSend/);
});

test("a separate company can select its own product host and display name", async () => {
  const env = { ...envWithAddr, COMPANY_PRODUCT_ORIGIN: "https://qa.example.org", COMPANY_NAME: "A & B" };
  const html = await lifted.marketingFooter(env, EMAIL);
  assert.match(html, /https:\/\/qa.example.org\/unsubscribe/);
  assert.match(html, /A &amp; B/);
  assert.doesNotMatch(html, /Lazynext|discount|signup/);
  await assert.rejects(lifted.unsubUrl({ ...env, COMPANY_PRODUCT_ORIGIN: "https://example.org/other" }, EMAIL));
});

test("campaign creation stamps consent_basis and rejects unknown values", () => {
  assert.match(src, /"name", "subject", "html", "segment", "consent_basis"/);
  assert.match(src, /consent_basis must be 'opt_in' or 'prospect'/);
});

test("migration 013 adds the column and stamps campaign 9 prospect", () => {
  assert.match(migration, /ALTER TABLE email_campaigns ADD COLUMN consent_basis TEXT NOT NULL DEFAULT 'opt_in'/);
  assert.match(migration, /id = 9 AND name = 'outreach-shipped-stack-2026-11-03'/);
});