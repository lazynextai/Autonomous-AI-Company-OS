import test from "node:test";
import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import { inbox } from "../scripts/pilot-runtime.mjs";

test("test inbox accepts only scoped records, counts real duplicates and isolates its read, write and erase roles", async t => {
  const sink = await inbox();
  t.after(() => sink.close());
  const trace = randomBytes(16).toString("hex");
  const event = { id: "event-1", trace, destination: "test-list", release: "r1" };
  const path = "receipts/" + trace;
  const put = data => sink.request("writer", "records", data);
  const get = () => sink.request("reader", path);
  const remove = (role, confirmation) => sink.request(role, path, undefined, {
    method: "DELETE", headers: {
      authorization: "Bearer " + sink.bindings["TEST_INBOX_" + role.toUpperCase() + "_TOKEN"],
      "x-confirm-trace": confirmation,
    },
  });
  assert.equal((await sink.request("writer", path)).status, 403);
  assert.equal((await sink.request("reader", "records", event)).status, 403);
  assert.equal((await sink.request("anonymous", path)).status, 401);
  assert.equal((await put({ ...event, name: "unnecessary" })).status, 400);
  assert.equal((await put({ ...event, trace: "customer" })).status, 400);
  assert.equal((await put({ ...event, destination: "email@example.invalid" })).status, 400);
  assert.deepEqual(await (await get()).json(), { trace, events: [], complete: true });
  const writes = await Promise.all(Array.from({ length: 5 }, () => put(event).then(r => r.json())));
  assert.equal(writes.filter(r => r.replay === false && r.saved).length, 1);
  assert.equal(writes.filter(r => r.replay === true).length, 4);
  assert.equal((await put({ ...event, release: "other" })).status, 409);
  await put({ ...event, id: "event-2" });
  await put({ ...event, id: "event-3", destination: "other-test" });
  const reply = await (await get()).json();
  assert.equal(reply.events.length, 3);
  assert.deepEqual(reply.events[2], { id: "event-3", destination: "other-test", release: "r1" });
  const head = await sink.request("reader", path, undefined, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  assert.equal((await remove("read", trace)).status, 403);
  assert.equal((await remove("erase", "other")).status, 400);
  const deletion = await (await remove("erase", trace)).json();
  assert.equal(deletion.deleted, 3);
  assert.equal(deletion.remaining, 0);
  assert.equal(deletion.retryBlockedUntil - deletion.checkedAt, 86400000);
  assert.equal(JSON.stringify(deletion).includes(trace), false);
  const second = await (await remove("erase", trace)).json();
  assert.equal(second.deleted, 0);
  assert.equal(second.retryBlockedUntil, deletion.retryBlockedUntil);
  assert.equal((await (await get()).json()).events.length, 0);
  assert.equal((await put(event)).status, 410);
  assert.equal((await put({ ...event, id: "event-4" })).status, 410);
  assert.equal((await put({ ...event, id: "event-4", trace: randomBytes(16).toString("hex") })).status, 200);
  assert.equal((await sink.db.prepare("SELECT COUNT(*) AS n FROM test_records").first()).n, 1);
  const marker = await sink.db.prepare("SELECT * FROM closed_test_traces").first();
  assert.deepEqual(Object.keys(marker).sort(), ["expires_at", "trace_digest"]);
  assert.equal(JSON.stringify(marker).includes(trace), false);
  await sink.db.prepare("UPDATE closed_test_traces SET expires_at=1").run();
  await sink.db.prepare("UPDATE test_records SET expires_at=1").run();
  assert.equal((await (await get()).json()).events.length, 0);
  assert.equal((await sink.db.prepare("SELECT COUNT(*) AS n FROM test_records").first()).n, 1);
  assert.equal((await put({ ...event, id: "another", trace: randomBytes(16).toString("hex") })).status, 200);
  assert.equal((await sink.db.prepare("SELECT COUNT(*) AS n FROM closed_test_traces").first()).n, 0);
  assert.deepEqual((await sink.db.prepare("SELECT event_id FROM test_records").all()).results, [{ event_id: "another" }]);
  await sink.db.prepare("UPDATE test_records SET expires_at=1").run();
  await (await sink.mf.getWorker()).scheduled();
  assert.equal((await sink.db.prepare("SELECT COUNT(*) AS n FROM test_records").first()).n, 0);
  assert.equal((await sink.db.prepare("SELECT COUNT(*) AS n FROM closed_test_traces").first()).n, 0);
});

test("the observer gets exactly two scoped traces from one read, in the requested order", async t => {
  const sink = await inbox();
  t.after(() => sink.close());
  const traces = ["b".repeat(32), "a".repeat(32)];
  const read = (payload = {traces}, role = "reader") => sink.request(role, "observations", payload);
  for (const role of ["writer", "eraser"]) assert.equal((await read({traces}, role)).status, 403);
  assert.equal((await sink.request("reader", "observations")).status, 405);
  for (const bad of [{traces: []}, {traces: traces.slice(0,1)}, {traces: [traces[0], traces[0]]},
    {traces: ["not-a-trace", traces[1]]}, {traces: [...traces, "c".repeat(32)]}, {traces, extra: true}])
    assert.equal((await read(bad)).status, 400);
  assert.deepEqual((await (await read()).json()).probes,
    traces.map(trace => ({trace, complete: true, events: []})));
  for (const [i, trace] of [...traces, "c".repeat(32)].entries()) {
    const written = await sink.request("writer", "records",
      {trace, savedAlias:trace, destination: i === 1 ? "wrong" : "test", id: "r" + i, release: "v1"});
    assert.equal(written.status, 200);
  }
  const response = await read();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const expected = {policy: "pair/1", probes: traces.map((trace, i) => ({trace, complete: true,
    events: [{id: "r" + i, destination: i === 1 ? "wrong" : "test", release: "v1"}]}))};
  assert.deepEqual(await response.json(), expected);
  assert.deepEqual(await (await read()).json(), expected);
});
