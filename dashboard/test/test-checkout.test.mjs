import { test } from "node:test";
import assert from "node:assert/strict";
import { checkoutRequest, checkoutSession, sandboxAddress, plans } from "../lib/test-checkout.ts";
import {
  offers,
  startCopy,
  applyAction,
  options,
  net,
  reconcile,
  hasAccess,
  providerBalance,
  fmt,
  reportCopy,
  runSuite,
} from "../lib/checkout-copy.ts";

const root = "https://test.checkout.dodopayments.com/session/";
const session = "cks_example00001";
const address = root + session;
const input = { plan: "Team", mode: "test" };
const product = { product_id: "pdt_FakeTeam01", is_recurring: true, name: "Team" };
const price = {
  type: "recurring_price",
  price: 4900,
  currency: "USD",
  payment_frequency_count: 1,
  payment_frequency_interval: "Month",
  trial_period_days: 0,
};
const row = { ...product, price: 4900, price_detail: price, currency: "USD" };
const record = { ...product, price };
const ready = { mode: "test", session_id: session, checkout_url: address, private: "hidden" };
const complete = { status: 200, checkout_url: address, mode: "test" };
async function run({ body = input, items = [row], detail = record, result = ready, configured, fail } = {}) {
  const calls = [];
  async function call(path, data, method, internal) {
    calls.push([path, method, data]);
    assert.equal(internal, true);
    if (calls.length === fail) throw Error("hidden");
    return Response.json([{ items }, detail, result][calls.length - 1]);
  }
  const response = await checkoutSession(body, call, configured);
  assert.doesNotMatch(JSON.stringify(response), /hidden|pdt_/);
  return { response, calls };
}
test("hosted checkout has one exact destination and private session, never a live host", async () => {
  const { response, calls } = await run();
  assert.deepEqual(response, complete);
  assert.deepEqual(calls, [
    ["/api/v1/billing/products", "GET", undefined],
    ["/api/v1/billing/products/pdt_FakeTeam01", "GET", undefined],
    ["/api/v1/billing/checkout", "POST", { product_id: product.product_id, plan: "Team" }],
  ]);
  for (const url of [
    null,
    [],
    false,
    address + "?return=1",
    address + "#confirm",
    address + "/../",
    address + "\n",
    address.replace("test.", ""),
    address.replace(".com/", ".com.example.org/"),
    address.replace(".com/", ".com@example.org/"),
    address.replace("https:", "http:"),
    "javascript:alert(1)",
    address.replace("cks_", "pdt_"),
    " " + address,
    address.replace(".com/", ".com:443/"),
  ]) {
    assert.equal(sandboxAddress(url), false);
    assert.equal((await run({ result: { ...ready, checkout_url: url } })).response.status, 503);
  }
  for (const result of [
    null,
    { ...ready, mode: "live" },
    { ...ready, session_id: "cks_different" },
    { ...ready, session_id: undefined },
  ])
    assert.equal((await run({ result })).response.status, 503);
});
test("reject mismatched origin, missing step-up, untrusted plans and unclear test product", async () => {
  const owner = "dashboard.lazynext.com";
  const headers = {
    host: owner,
    origin: "https://" + owner,
    "x-lz-confirm": "mutate",
    "content-type": "application/json",
    "sec-fetch-site": "same-origin",
  };
  assert.ok(checkoutRequest(new Headers(headers), ""));
  assert.ok(!checkoutRequest(new Headers(headers), "?plan=Team"));
  for (const key of Object.keys(headers))
    assert.ok(!checkoutRequest(new Headers({ ...headers, [key]: "other" }), ""));
  for (const body of [
    null,
    "Team",
    ["Team"],
    { ...input, buyer: "hidden" },
    { ...input, plan: "Review" },
    { ...input, mode: "live" },
    { ...input, plan: "constructor" },
  ]) {
    const blocked = await run({ body });
    assert.equal(blocked.calls.length, 0);
    assert.equal(blocked.response.status, 400);
  }
  for (const items of [
    [],
    [row, row],
    Array(100).fill(row),
    [{ ...row, price: 4800 }],
    [{ ...row, product_id: "../.." }],
    [{ ...row, archived: true }],
    [{ ...row, is_recurring: false }],
    [{ ...row, currency: "INR" }],
  ]) {
    const blocked = await run({ items });
    assert.equal(blocked.calls.length, 1);
    assert.equal(blocked.response.status, 503);
  }
  for (const extra of [
    { price: 19900 },
    { currency: "JPY" },
    { type: "one_time_price" },
    { payment_frequency_interval: "Year" },
    { payment_frequency_count: 2 },
    { trial_period_days: 7 },
  ]) {
    const blocked = await run({ detail: { ...record, price: { ...price, ...extra } } });
    assert.equal(blocked.calls.length, 2);
    assert.equal(blocked.response.status, 503);
  }
  assert.equal((await run({ configured: "pdt_wrongproduct" })).calls.length, 1);
  for (const fail of [1, 2, 3]) {
    const blocked = await run({ fail });
    assert.equal(blocked.calls.length, fail);
    assert.equal(blocked.response.status, 503);
  }
});
test("both company test plans require the expected cents and schedule", async () => {
  for (const name of ["Team", "Scale"]) {
    assert.equal(offers[name].cents, plans[name]);
    const p = { ...price, price: plans[name] };
    const ok = await run({
      body: { ...input, plan: name },
      items: [{ ...row, price: plans[name], price_detail: p, name }],
      detail: { ...record, price: p, name },
    });
    assert.deepEqual(ok.response, complete);
  }
});
test("66 buyer checks including retries, settlement, renewals, partial refunds and cancellations", () => {
  let count = 0;
  for (const plan of ["Team", "Scale", "Review"]) {
    for (const r of runSuite(plan)) {
      count++;
      assert.ok(r.passed, plan + " " + r.label);
      assert.match(r.details, /PRIVATE TEST/);
    }
    const copy = startCopy(plan, 100);
    assert.throws(() => applyAction(copy, "paid", 99));
    assert.throws(() => applyAction(copy, "paid", 3600100));
    assert.throws(() => applyAction(copy, "refund", 101));
    const waiting = applyAction(copy, "delayed", 101);
    assert.deepEqual(options(waiting), ["deliver"]);
    assert.match(reconcile(waiting), /missing/);
    const settled = applyAction(waiting, "deliver", 102);
    assert.equal(reconcile(settled), "");
    assert.equal(copy.posted.length, 0);
    const repeated = applyAction(settled, "replay", 103);
    assert.equal(net(repeated.posted), offers[plan].cents);
    assert.equal(providerBalance(repeated), fmt(offers[plan].cents));
    assert.equal(providerBalance(applyAction(repeated, "conflict", 104)), "Unclear");
    assert.match(reconcile({ ...repeated, posted: [...repeated.posted, ...repeated.posted] }), /ledger/);
    const changed = { ...settled.provider[0], cents: 501 };
    assert.match(reconcile({ ...settled, provider: [...settled.provider, changed] }), /conflicting/);
    const double = applyAction(repeated, "duplicate", 104);
    assert.equal(double.stage, "hold");
    assert.equal(providerBalance(double), fmt(2 * offers[plan].cents));
    assert.deepEqual(options(double), []);
    assert.match(reportCopy(double), /Two charges/);
    if (plan === "Review") assert.throws(() => applyAction(settled, "renew", 105));
  }
  assert.equal(count, 66);
});
test("all short action sequences keep held orders locked and balance separate per period", () => {
  let n = 0;
  for (const plan of ["Team", "Scale", "Review"]) {
    const walk = (copy, depth) => {
      n++;
      assert.ok(net(copy.posted) >= 0);
      if (hasAccess(copy)) {
        assert.equal(providerBalance(copy), fmt(net(copy.posted)));
        if (copy.stage === "ending") assert.ok(!options(copy).includes("renew"));
        assert.equal(reconcile(copy), "");
        assert.ok(net(copy.posted, copy.cycle) > 0);
      }
      if (copy.stage === "hold") assert.deepEqual(options(copy), []);
      if (depth < 6) for (const a of options(copy)) walk(applyAction(copy, a, depth), depth + 1);
    };
    walk(startCopy(plan, 0), 0);
  }
  assert.ok(n > 5000);
});
