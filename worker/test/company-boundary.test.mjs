import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadModule, fakeKv } from "./helpers/lift.mjs";

const json = (data, status = 200) => Response.json(data, { status });

test("the simulated billing provider cannot use a live host or follow a redirect", async () => {
  const calls = [];
  const { dodoFetch } = loadModule("billing.ts", {
    json, fetch(url, init) { calls.push([url, init.redirect]); return Response.redirect("https://other.invalid",307); },
  }, ["dodoFetch"]);
  const env = { DODO_API_KEY: "fixture" };
  assert.equal((await dodoFetch({ ...env, DODO_API_BASE: "https://other.invalid" }, "/checkouts")).status, 503);
  assert.equal(calls.length, 0);
  const rejected = await dodoFetch(env, "/checkouts");
  assert.equal(rejected.status, 502);
  assert.equal(rejected.headers.get("location"),null);
  assert.deepEqual(calls, [["https://test.dodopayments.com/checkouts", "manual"]]);
  const src = readFileSync(new URL("../src/billing.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /signwellSendFromTemplate|brevoSend|live\.dodopayments/);
  assert.match(src, /billing_mode: "test"/);
  assert.match(src, /collected_revenue: null/);
});

test("a separately configured company uses its own sender with the test transport", async () => {
  const { brevoSend } = loadModule("services.ts", {}, ["brevoSend"]);
  const env = { COMPANY_NAME: "Pilot Test", COMPANY_SENDER: "updates@example.invalid",
    BREVO_API_KEY: "fixture", EPHEMERAL: fakeKv() };
  const calls = [];
  const result = await brevoSend(env, "demo@example.invalid", "Test", "<p>Example</p>", undefined, undefined,
    "fixture", async (_, init) => {
      calls.push(JSON.parse(init.body));
      return json({ messageId: "example" });
    });
  assert.equal(result.ok, true);
  assert.deepEqual(calls[0].sender, { email: env.COMPANY_SENDER, name: env.COMPANY_NAME });
  assert.doesNotMatch(JSON.stringify(calls), /lazynext/i);
});
