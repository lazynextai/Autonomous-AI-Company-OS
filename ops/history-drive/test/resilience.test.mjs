import { test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { deliver } from "../index.mjs";
import {
  setup,
  fixture,
  database,
  tick,
  date,
  google,
  video,
  folderId,
  fileId,
  png,
  tarEntry,
} from "./fakes.mjs";
import { Bundle, chat, collect, mailing } from "../src/history.mjs";
import { mediaSource } from "../src/media.mjs";
import { sha } from "../src/safety.mjs";
import { matched } from "../src/input-tar.mjs";
import { authorize } from "../src/identity.mjs";
import { Destination } from "../src/drive.mjs";

test("a failed later copy never edits, deletes or replaces earlier company files", async () => {
  const { env, blobs } = await setup();
  const d = google();
  const baseline = await deliver(env, "run-88-1", tick, d.fetch);
  const contents = Buffer.from(d.stored);
  const original = structuredClone(d.file);
  const later = google({ short: true });
  await assert.rejects(deliver(env, "run-89-1", tick, later.fetch), /chunk_not_saved/);
  assert.equal(later.stored, null);
  assert.equal(later.file, null);
  blobs.delete("postiz-backup/latest.sql.gz");
  await assert.rejects(deliver(env, "run-90-1", tick, later.fetch), /no_snapshot/);
  for (const [path, method] of [...later.calls, ...d.calls]) {
    assert.ok(!["DELETE", "PATCH"].includes(method));
    if (method !== "GET") assert.ok(["/token", "/upload/drive/v3/files"].includes(path));
  }
  assert.equal(sha(d.stored), baseline.sha256);
  assert.deepEqual(d.stored, contents);
  assert.deepEqual(d.file, original);
  assert.equal((await deliver(env, "run-88-1", tick, d.fetch)).sha256, baseline.sha256);
  assert.equal(d.uploads, 1);
});

test("newly shared folder stops the last chunk even after delivery has begun", async () => {
  const { env } = await setup();
  const d = google();
  const change = async (target, opts) => {
    if (d.offset > 0 && new URL(target).pathname.endsWith("/" + folderId + "/permissions")) {
      return Response.json({ permissions: [{ type: "anyone", role: "reader" }] });
    }
    return d.fetch(target, opts);
  };
  await assert.rejects(deliver(env, "run-100-2", tick, change), /drive_sharing/);
  assert.equal(d.slices.length, 1);
  assert.equal(d.stored, null);
});

test("a file that changes during readback cannot earn a successful receipt", async () => {
  const { env } = await setup();
  const d = google();
  let count = 0;
  const update = async (target, opts) => {
    if (new URL(target).pathname.endsWith("/" + fileId) && ++count === 3) d.file.name = "moved";
    return d.fetch(target, opts);
  };
  await assert.rejects(deliver(env, "run-200-1", tick, update), /copy_changed/);
});

test("missing scope, short-lived grants and foreign folder markers stop before reading records", async () => {
  const { env } = await setup();
  const auth = JSON.parse(env.HISTORY_CONNECTION);
  for (const changes of [{ scope: "" }, { refresh_token_expires_in: 604800 }]) {
    const d = google();
    const token = async (p, opts) => {
      const response = await d.fetch(p, opts);
      return Response.json({ ...(await response.json()), ...changes });
    };
    await assert.rejects(new Destination(folderId, token).connect(auth), /drive_scope/);
    assert.equal(d.calls.length, 1);
  }
  const d = google({ folder: { appProperties: {} } });
  await assert.rejects(deliver(env, "run-201-1", tick, d.fetch), /drive_folder/);
  assert.equal(d.uploads, 0);
});

test("company channel files require an intact post, matching channel, attachment ID and file record", () => {
  for (const [mutate, missing] of [
    [(m) => (m.posts[1][10] = null), false],
    [(m) => (m.posts[1][10] = '["unknown"]'), true],
    [(m) => (m.posts[1][10] = '["other"]'), true],
    [(m) => (m.fileinfo[1][2] = 1), false],
    [(m) => (m.fileinfo[1][3] = "private"), true],
    [(m) => (m.fileinfo[1][4] = "remote"), false],
    [(m) => (m.fileinfo[1][5] = "t"), false],
  ]) {
    const data = fixture().mattermost;
    mutate(data);
    const b = new Bundle(tick, "example.invalid");
    chat(b, database("mattermost", data), sha("team"));
    assert.equal(b.files.size, 0);
    assert.equal(b.missing.has("chat_attachment_reference"), missing);
  }
});

test("company campaign library is deduplicated while arbitrary URL references remain offline", () => {
  const data = fixture().listmonk;
  data.media.push(["f1", "owned.png", date]);
  data.campaign_media.push(["1", "f1", "original.png"]);
  data.campaigns[1][7] =
    '<img src="https://listmonk.lazynext.com/uploads/owned.png"><img src="https://listmonk.lazynext.com/uploads/unknown.png"><video src="https://example.invalid/"></video>';
  const b = new Bundle(tick, "unused");
  mailing(b, database("listmonk", data), sha("admin"));
  assert.equal(b.files.size, 1);
  assert.equal(b.entries[0].attachments.length, 1);
  assert.ok(b.missing.has("unconfirmed_campaign_file"));
  for (const href of [
    "https://example.invalid/",
    "https://example.invalid/%ff",
    "https://listmonk.lazynext.com/%fff",
    "https://listmonk.lazynext.com/uploads/a.png?token=abc",
  ])
    assert.equal(mediaSource(href, "unused"), null);
});

test("standalone platform images are included once across pages with no external links", async () => {
  const { env } = await setup();
  const path = "media/12345678-1234-4567-8901-123456789abc";
  const libraryItem = { key: path, uploaded: new Date(tick) };
  env.MEDIA.list = async ({ prefix, cursor }) => {
    assert.equal(prefix, "media/");
    return cursor
      ? { objects: [libraryItem, { ...libraryItem, key: "media/secret.png" }], truncated: false }
      : {
          objects: [
            libraryItem,
            { ...libraryItem, key: path.replace("8901", "8301"), uploaded: new Date("2020-01-01") },
          ],
          cursor: "next",
          truncated: true,
        };
  };
  const loaded = await collect(env, tick);
  assert.equal(loaded.files.size, 3);
  assert.ok(loaded.files.has("r2/" + path));
});

test("never commit damaged inputs even when a chunk has already left", async () => {
  const { env, blobs } = await setup();
  const d = google();
  const bad = Buffer.from(video);
  bad[4] ^= 1;
  blobs.set(
    "mattermost-backup/files-latest.tgz",
    gzipSync(Buffer.concat([tarEntry("files/day/movie.mp4", bad), Buffer.alloc(1024)])),
  );
  await assert.rejects(deliver(env, "run-11-2", tick, d.fetch), /invalid_file/);
  assert.equal(d.file, null);
  assert.equal(d.stored, null);
});

test("malformed, linked and duplicate chat attachments are rejected", async () => {
  const name = "files/day/a.png";
  const stream = (bytes) => new Response(bytes).body;
  const file = tarEntry(name, png);
  const wrong = Buffer.from(file);
  wrong[2] ^= 1;
  for (const bytes of [
    Buffer.alloc(1024),
    file.subarray(0, 511),
    Buffer.concat([file, file, Buffer.alloc(1024)]),
    Buffer.concat([tarEntry(name, png, "2"), Buffer.alloc(1024)]),
    wrong,
    tarEntry("pax", Buffer.alloc(65537), "x"),
  ]) {
    const wanted = new Map([[name, { size: png.length }]]);
    await assert.rejects(async () => {
      for await (const part of matched(stream(bytes), wanted))
        for await (const block of part.bytes) void block;
    });
  }
});

test("obviously invalid caller tokens do not cause an identity key request", async () => {
  for (const token of [
    "abc",
    "a.b.c",
    "A".repeat(20000) + ".b.c",
    Buffer.from('{"alg":"none"}').toString("base64url") + ".a.b",
  ]) {
    const req = new Request("https://example.invalid", { headers: { authorization: "Bearer " + token } });
    let fetched = false;
    await assert.rejects(
      authorize(req, async () => {
        fetched = true;
      }),
    );
    assert.equal(fetched, false);
  }
});

test("structured company uploads without a library entry are preserved without reviving deleted files", async () => {
  const origin = "https://pub-" + "4".repeat(32) + ".r2.dev/";
  const example = "AbCdEf1234.png";
  for (const caseName of [
    "direct",
    "other catalog",
    "deleted",
    "second org",
    "external",
    "markup",
    "nested",
    "query",
  ]) {
    const { env } = await setup(({ postiz: p }) => {
      if (caseName !== "second org") p.organization.splice(2, 1);
      const ref = origin + example;
      if (caseName === "deleted" || caseName === "other catalog") {
        p.media.push([
          "private",
          caseName === "deleted" ? "org" : "outside",
          caseName === "deleted" ? date : null,
          date,
          ref,
        ]);
      }
      if (caseName === "markup") {
        p.post[1][9] = '<img src="' + ref + '">';
      } else {
        const path =
          caseName === "nested"
            ? origin + "other/" + example
            : caseName === "query"
              ? ref + "?tracking=1"
              : caseName === "external"
                ? "https://example.invalid/" + example
                : ref;
        p.post[1][10] = JSON.stringify([{ path }]);
      }
    });
    const b = await collect(env, tick);
    assert.equal(b.files.has("r2/" + example), caseName === "direct", caseName);
  }
});
