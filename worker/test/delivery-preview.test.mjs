import assert from "node:assert/strict";
import test from "node:test";
import { inbox, preview } from "../scripts/pilot-runtime.mjs";

const headers = { "X-Lazynext-Preview": "sandbox", "X-Lazynext-Release": "build-101" };
const trace = "97".repeat(16);
const submit = "/_lazynext/submit/newsletter";
const payload = "email=" + trace + "%40lazynext.invalid";
async function post(app, body = payload, update = {}, path = submit) {
  return app.mf.dispatchFetch(app.url + path, {
    method: "POST",
    headers: { ...headers, "content-type": "application/x-www-form-urlencoded", ...update },
    body,
  });
}
async function run(t, settings = {}, opts = {}) {
  const sink = await inbox();
  t.after(sink.close);
  const app = await preview(sink, settings, opts);
  t.after(app.close);
  const read = async () => (await (await sink.request("reader", "receipts/" + trace)).json()).events;
  return { app, sink, read };
}
test("private reference handler preserves the server release, list and logical record on replay", async (t) => {
  const { app, sink, read } = await run(t, { PREVIEW_TEST_LIST: "other-list" });
  const page = await app.mf.dispatchFetch(app.url + "/landing", { headers });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /form id="newsletter"/);
  for (const _ of [1, 2]) {
    const r = await post(app);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-lazynext-release"), "build-101");
    const text = await r.text();
    assert.match(text, /role="status">Subscribed/);
    assert.ok(!text.includes(trace) && !text.includes(sink.bindings.TEST_INBOX_WRITE_TOKEN));
  }
  assert.deepEqual(await read(), [
    { id: "subscriber-" + trace, destination: "other-list", release: "build-101" },
  ]);
});
test("refuse other input, live addresses, stale builds and paths before writing", async (t) => {
  const { app, read } = await run(t);
  assert.equal((await app.mf.dispatchFetch(app.url + "/landing")).status, 403);
  for (const [body, update, path, status] of [
    ["email=person%40example.invalid", {}, submit, 400],
    [payload + "&slot=other", {}, submit, 400],
    [payload, { "x-lazynext-release": "older" }, submit, 409],
    [payload, { cookie: "blocked" }, submit, 403],
    [payload, { "x-lazynext-preview": "wrong" }, submit, 403],
    [payload, { "content-type": "application/json" }, submit, 415],
    [payload, {}, submit + "?forward=other", 403],
    [payload, {}, submit + "-other", 404],
    ["a".repeat(257), {}, submit, 413],
  ]) {
    const r = await post(app, body, update, path);
    assert.equal(r.status, status);
    assert.doesNotMatch(await r.text(), /Subscribed/);
  }
  assert.deepEqual(await read(), []);
});
test("missing configuration or an inconclusive write never returns a success screen or retries", async (t) => {
  let calls = 0;
  const options = {
    handler: () => {
      calls++;
      return Response.json({ incomplete: true });
    },
  };
  const { app, read } = await run(t, {}, options);
  const failure = await post(app);
  assert.equal(failure.status, 503);
  assert.equal(calls, 1);
  assert.doesNotMatch(await failure.text(), /Subscribed/);
  assert.deepEqual(await read(), []);
  const disabled = await run(t, { PREVIEW_MODE: "off" }, options);
  assert.equal((await post(disabled.app)).status, 503);
  assert.equal(calls, 1);
});

test("do not follow or signal a redirected test write", async (t) => {
  const calls = [];
  const { app, read } = await run(
    t,
    {},
    {
      handler: (req) => {
        calls.push(req.url);
        return Response.redirect("https://other.invalid", 307);
      },
    },
  );
  const r = await post(app);
  assert.equal(r.status, 503);
  assert.doesNotMatch(await r.text(), /Subscribed|other\.invalid/);
  assert.deepEqual(calls, ["https://inbox.invalid/records"]);
  assert.deepEqual(await read(), []);
});
