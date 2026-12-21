import assert from "node:assert/strict";
import test from "node:test";
import { replayWithConflict } from "../scripts/retry-fixture.mjs";

test("the initial result is read before dispatching the conflicting test write", async () => {
  await Promise.all(Array.from({ length: 8 }, async (_, index) => {
    const wire = Object.freeze({ id: "example-" + index, destination: "qa-list" });
    const replay = index % 2 === 0;
    const original = Response.json({ saved: true, replay, extra: "omit" }, { headers: { "x-example": "omit" } });
    const refused = Response.json({ error: "conflict" }, { status: 409 });
    let calls = 0;
    const reply = await replayWithConflict({
      async request(role, path, body) {
        assert.deepEqual([role, path], ["writer", "records"]);
        if (++calls === 1) {
          assert.equal(body, wire);
          return original;
        }
        assert.ok(original.bodyUsed);
        assert.deepEqual(body, { id: wire.id, destination: "wrong-list" });
        return refused;
      },
    }, wire);
    assert.equal(calls, 2);
    assert.ok(refused.bodyUsed);
    assert.equal(reply.headers.get("x-example"), null);
    assert.deepEqual(await reply.json(), { saved: true, replay });
  }));
});

test("an absent or invalid first confirmation never triggers another write", async () => {
  for (const first of [
    Response.json({ saved: true, replay: false }, { status: 410 }),
    new Response(null, { headers: { "content-type": "application/json" } }),
    new Response("{}"), Response.json(null), Response.json({ saved: false, replay: true }),
    Response.json({ saved: true, replay: 1 }), Response.json({ saved: true }),
  ]) {
    let calls = 0;
    await assert.rejects(replayWithConflict({ request() { calls++; return first; } }, {}));
    assert.equal(calls, 1);
  }
});

test("the local challenge requires an actual refusal", async () => {
  for (const status of [200, 410, 503]) {
    const answers = [Response.json({ saved: true, replay: false }), Response.json({}, { status })];
    await assert.rejects(replayWithConflict({ request: () => answers.shift() }, {}), /Unexpected retry result/);
    assert.equal(answers.length, 0);
  }
});
