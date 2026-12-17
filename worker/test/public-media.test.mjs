import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadModule } from "./helpers/lift.mjs";

const id = "9d065c09-3acc-4823-bc89-29befb317acf";
const path = `/media/${id}`;
const json = (data, status) => Response.json(data, { status });
const { handleMediaServe } = loadModule("services.ts", { json }, ["handleMediaServe"]);

function fixture(meta, found = true) {
  const reads = [];
  const bytes = new Uint8Array([65, 66, 67]).buffer;
  const env = {
    EPHEMERAL: {
      async get(key, format) {
        reads.push([key, format]);
        if (key === `media:${id}:meta`) return meta;
        assert.equal(key, `media:${id}`);
        assert.equal(format, "arrayBuffer");
        return bytes;
      },
    },
    MEDIA: {
      async get(key) {
        reads.push([key]);
        assert.equal(key, `media/${id}`);
        return found ? { arrayBuffer: async () => bytes } : null;
      },
    },
  };
  const serve = (method = "GET", route = path) =>
    handleMediaServe(new Request("https://media.example.test" + route, { method }), env, route);
  return { reads, serve };
}

test("only GET and HEAD for a canonical media identifier reach storage", async () => {
  const { reads, serve } = fixture("{}");
  for (const route of ["/media/", "/media/another-folder/example", `${path}/extra`,
    "/media/" + "-".repeat(36), "/media/" + "a".repeat(36)]) {
    assert.equal((await serve("GET", route)).status, 404);
  }
  assert.equal((await serve("POST")).status, 404);
  assert.deepEqual(reads, []);
});

test("orphaned, invalid and non-media entries never open an object", async () => {
  for (const metadata of [null, "incomplete", "null", "{}", '{"type":"text/plain"}',
    '{"type":"image/png","store":"other"}']) {
    const { reads, serve } = fixture(metadata);
    assert.equal((await serve()).status, 404);
    assert.deepEqual(reads, [[`media:${id}:meta`, undefined]]);
  }
});

test("a missing or mismatched object is never substituted with another copy", async () => {
  for (const [size, found] of [[3, false], [7, true]]) {
    const { reads, serve } = fixture(JSON.stringify({ type: "image/png", store: "r2", size }), found);
    assert.equal((await serve()).status, 404);
    assert.deepEqual(reads.map(([key]) => key), [`media:${id}:meta`, `media/${id}`]);
  }
});

test("media and legacy key-value uploads retain their type, size and HEAD behavior", async () => {
  for (const store of ["r2", "kv", undefined]) {
    const { reads, serve } = fixture(JSON.stringify({ type: "image/png", store, size: 3 }), store === "r2");
    for (const method of ["GET", "HEAD"]) {
      const res = await serve(method);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("content-type"), "image/png");
      assert.equal(res.headers.get("content-length"), "3");
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      assert.equal(await res.text(), method === "HEAD" ? "" : "ABC");
    }
    if (store === "kv") assert.ok(!reads.some(([key]) => key.includes("/")));
  }
});

test("image-required Postiz targets reference the public 800 by 600 brand card", async () => {
  const requests = [];
  const transport = async (url, options) => {
    assert.equal(new URL(url).origin, "https://fixture.test");
    requests.push(options.method);
    if (options.method === "GET") {
      return Response.json(["instagram", "pinterest", "dribbble", "mastodon"]
        .map(identifier => ({ id: identifier, identifier })));
    }
    const { posts } = JSON.parse(options.body);
    assert.equal(posts.length, 4);
    for (const item of posts) {
      const media = item.value[0].image;
      if (item.integration.id === "mastodon") {
        assert.deepEqual(media, []);
        continue;
      }
      assert.equal(media.length, 1);
      assert.equal(media[0].path, "https://lazynext.com/lazynext-card.png");
      assert.match(media[0].alt, /Lazynext/);
      const file = readFileSync(new URL("../../marketing/public/lazynext-card.png", import.meta.url));
      assert.equal(file.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      assert.equal(file.readUInt32BE(16), 800);
      assert.equal(file.readUInt32BE(20), 600);
    }
    return Response.json({ ok: true });
  };
  const { callConnector } = loadModule("services.ts", { fetch: transport, globalThis: { fetch: transport } }, ["callConnector"]);
  const result = await callConnector({}, "postiz", "fixture|*|https://fixture.test/api", { text: "Fixture" });
  assert.equal(result.ok, true);
  assert.deepEqual(requests, ["GET", "POST"]);
});
