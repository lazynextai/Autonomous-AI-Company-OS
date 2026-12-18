import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { Buffer } from "node:buffer";
import worker, { deliver } from "../index.mjs";
import { offlineRequest } from "../src/offline.mjs";
import { google, setup, tick, folderId } from "./fakes.mjs";

const url = "https://lazynext-history-drive.dry-hall-6a50.workers.dev/v1/offline";
const batch = "run-23456789-1";
const stamp = Math.floor(tick / 1000);
const day = new Date(tick).toISOString().slice(0, 10);
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const pub = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url").toString("hex");
const enrollment = pub + ":" + (stamp - 300);
function auth(target, time = stamp, key = privateKey) {
  const nonce = "af".repeat(16);
  const payload = ["history-offline-v1", "POST", url, time, nonce, target].join("\n");
  return "Device " + [time, nonce, target, sign(null, Buffer.from(payload), key).toString("hex")].join(".");
}
const request = (target) => new Request(url, { method: "POST", headers: { authorization: auth(target) } });

test("unauthenticated, modified and out-of-window requests cannot contact Drive", async () => {
  let calls = 0;
  const other = generateKeyPairSync("ed25519").privateKey;
  const cases = [
    ["", url, {}],
    [auth(batch, stamp, other), url, {}],
    [auth(batch, stamp - 61), url, {}],
    [auth(batch, stamp + 61), url, {}],
    [auth(batch).replace("23456789", "23456788"), url, {}],
    [auth("2026-02-31"), url, {}],
    [auth("2000-01-01"), url, {}],
    [auth("run-query"), url, {}],
    [auth(batch), url + "?id=1", {}],
    [auth(batch), url.replace("https:", "http:"), {}],
    [auth(batch), url.replace("dry-hall", "other"), {}],
    [auth(batch), url, { method: "GET" }],
    [auth(batch), url, { body: "unexpected" }],
    [auth(batch), url, { range: "bytes=0-20" }],
  ];
  for (const [authorization, endpoint, { range, ...opts }] of cases) {
    const req = new Request(endpoint, {
      method: "POST", ...opts, headers: { authorization, ...(range ? { range } : {}) },
    });
    const r = await offlineRequest(req, { OFFLINE_READER: enrollment }, () => { calls++; }, tick);
    assert.equal(r.status, 404);
    assert.equal(await r.text(), "Not found");
    assert.match(r.headers.get("cache-control"), /no-store/);
  }
  assert.equal(calls, 0);
  assert.equal((await worker.fetch(request(batch), {})).status, 404);
  assert.equal((await worker.fetch(new Request(url.replace("offline", "save"), {
    method: "POST", headers: { authorization: auth(batch) },
  }), { OFFLINE_READER: enrollment })).status, 403);
});

async function sample() {
  const { env } = await setup();
  const d = google({ file: { createdTime: new Date(tick).toISOString() } });
  await deliver(env, batch, tick, d.fetch);
  const before = d.calls.length;
  const wrap = async (raw, init) => {
    const target = new URL(raw);
    if (target.pathname === "/drive/v3/files") {
      const q = target.searchParams.get("q");
      assert.ok(q.includes("'" + folderId + "' in parents") && q.includes("trashed = false"));
      assert.ok(q.includes("tar-age-v1"));
      assert.ok(q.includes("createdTime >=") || q.includes("lazynextBatch"));
      return Response.json({ files: d.results ?? [d.file] });
    }
    return d.fetch(raw, init);
  };
  env.OFFLINE_READER = enrollment;
  return { d, env, before, run: (t) => offlineRequest(request(t), env, wrap, tick) };
}

test("the restricted day index contains only transfer metadata and exact ciphertext is streamed back", async () => {
  const { d, before, run } = await sample();
  const index = await run(day);
  assert.equal(index.status, 200);
  assert.deepEqual(await index.json(), { entries: [{
    batch, at: tick, bytes: d.stored.length, sha256: d.file.sha256Checksum, complete: true,
  }] });
  const response = await run(batch);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), d.stored);
  assert.equal(d.uploads, 1);
  assert.ok(d.calls.slice(before).every(([path, m]) => m === "GET" || path === "/token"));
  assert.equal((await run("run-23456790-1")).status, 503);
});

test("private files outside enrollment, duplicate and incomplete copies are refused", async () => {
  const { d, env, run } = await sample();
  d.results = [d.file, d.file];
  assert.equal((await run(day)).status, 503);
  assert.equal((await run(batch)).status, 503);
  d.results = undefined;
  env.OFFLINE_READER = pub + ":" + (stamp + 1);
  assert.equal((await run(batch)).status, 503);
  env.OFFLINE_READER = enrollment;
  d.file.shared = true;
  assert.equal((await run(batch)).status, 503);
  d.file.shared = false;
  d.file.appProperties.complete = "no";
  d.file.name = d.file.name.replace(".tar.age", " incomplete.tar.age");
  assert.equal((await run(batch)).status, 503);
  assert.equal((await (await run(day)).json()).entries[0].complete, false);
});

test("changed ciphertext and sharing changes during download never pass the readback", async () => {
  const { d, run } = await sample();
  d.stored[9000] ^= 1;
  await assert.rejects((await run(batch)).arrayBuffer(), /Transfer incomplete/);
  d.stored[9000] ^= 1;
  const stream = (await run(batch)).body.getReader();
  assert.ok((await stream.read()).value.length);
  d.file.shared = true;
  await assert.rejects(stream.read(), /Transfer incomplete/);
});
