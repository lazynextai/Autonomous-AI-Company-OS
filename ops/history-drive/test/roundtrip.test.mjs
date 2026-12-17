import { test } from "node:test";
import assert from "node:assert/strict";
import { Decrypter } from "age-encryption";
import { deliver } from "../index.mjs";
import { setup, tick, google, png, video, untar, fixture, database } from "./fakes.mjs";
import { project } from "../src/snapshots.mjs";
import { collect } from "../src/history.mjs";
import { clean, sha } from "../src/safety.mjs";
import { mediaSource } from "../src/media.mjs";

const batch = "run-123-1";
test("two-chunk encrypted copy preserves eligible work, excludes private content and can be read back", async () => {
  const { env, identity } = await setup();
  const d = google();
  const receipt = await deliver(env, batch, tick, d.fetch);
  assert.equal(receipt.complete, true);
  assert.equal(d.slices.length, 2);
  assert.equal(receipt.sha256, sha(d.stored));
  assert.ok(!d.stored.includes("Public team message"));
  const decrypt = new Decrypter();
  decrypt.addIdentity(identity);
  const plain = await decrypt.decrypt(d.stored);
  const out = untar(plain);
  assert.deepEqual(out["Attachments/000001.png"], png);
  assert.deepEqual(out["Attachments/000002.mp4"], video);
  const data = JSON.parse(out["Records.json"]);
  assert.equal(data.entries.length, 6);
  assert.equal(data.files.length, 2);
  assert.equal(data.entries.filter((e) => e.status === "draft").length, 2);
  assert.equal(data.entries.filter((e) => e.kind === "message").length, 2);
  assert.equal(data.entries.at(-1).thread, "mattermost/m1");
  for (const k of [
    "PRIVATE",
    "DELETED",
    "DIRECT",
    "SHARED",
    "SYSTEM",
    "CANCELLED",
    "OTHER_ORG",
    "TRACKING",
    "@example",
    "recipient",
    "<script",
    "https://",
  ]) {
    assert.equal(Buffer.from(plain).includes(k), false, k);
  }
  assert.equal((await deliver(env, batch, tick, d.fetch)).sha256, receipt.sha256);
  assert.equal(d.uploads, 1);
  const damaged = Buffer.from(d.stored);
  damaged[damaged.length - 500] ^= 1;
  await assert.rejects(decrypt.decrypt(damaged));
});

for (const [name, options, tag] of [
  ["other account", { user: { emailAddress: "someone@example.invalid" } }, "wrong_company"],
  ["extra scope", { scope: "https://www.googleapis.com/auth/drive" }, "drive_scope"],
  ["shared parent", { folder: { shared: true } }, "drive_access"],
  ["folder in trash", { folder: { trashed: true } }, "drive_access"],
  ["additional user or link", { extra: true }, "drive_sharing"],
  ["other owner", { folder: { ownedByMe: false } }, "drive_access"],
  ["incomplete access list", { permissions: { nextPageToken: "more" } }, "drive_sharing"],
  [
    "folder replaced by shortcut",
    { folder: { mimeType: "application/vnd.google-apps.shortcut" } },
    "drive_folder",
  ],
  ["insufficient space", { limit: 1000 }, "drive_space"],
  ["malicious redirect", { location: "https://example.invalid/upload?upload_id=a" }, "session_origin"],
  ["short chunk acknowledgment", { short: true }, "chunk_not_saved"],
  ["shared file", { file: { shared: true } }, "drive_access"],
  ["wrong parent", { file: { parents: ["elsewhere"] } }, "wrong_destination"],
  ["altered remote content", { damage: true }, "readback_failed"],
  ["wrong checksum", { sha: "0".repeat(64) }, "drive_checksum"],
])
  test("refuses " + name, async () => {
    const { env } = await setup();
    const d = google(options);
    await assert.rejects(deliver(env, batch, tick, d.fetch), new RegExp(tag));
    if (
      ["wrong_company", "drive_scope", "drive_sharing", "drive_folder", "drive_space"].includes(tag) ||
      options.folder
    )
      assert.equal(d.uploads, 0);
  });

test("cannot transfer a corrupt source or switch recovery key", async () => {
  const { env, blobs, times } = await setup();
  const d = google();
  await assert.rejects(deliver({ ...env, RECIPIENT_SHA256: "bad" }, batch, tick, d.fetch), /key_mismatch/);
  await assert.rejects(deliver({ ...env, CHAT_TEAM: "bad" }, batch, tick, d.fetch), /chat_owner/);
  await assert.rejects(deliver({ ...env, MAIL_OWNER: "bad" }, batch, tick, d.fetch), /mailing_owner/);
  times.set("mattermost-backup/files-latest.tgz", tick - 3600_000);
  await assert.rejects(deliver(env, batch, tick, d.fetch), /unpaired_chat/);
  times.clear();
  times.set("postiz-backup/latest.sql.gz", tick - 6 * 3600_000);
  await assert.rejects(deliver(env, batch, tick, d.fetch), /stale_snapshot/);
  times.clear();
  blobs.set("postiz-backup/latest.sql.gz", Buffer.alloc(200));
  await assert.rejects(deliver(env, batch, tick, d.fetch));
  assert.equal(d.uploads, 0);
});
test("missing file retains the text but marks the copy incomplete", async () => {
  const { env, blobs } = await setup();
  blobs.delete("one.png");
  const d = google();
  await assert.rejects(deliver(env, batch, tick, d.fetch), /incomplete_backup/);
  assert.equal(d.file.appProperties.complete, "no");
  assert.match(d.file.name, /incomplete/);
  await assert.rejects(deliver(env, batch, tick, d.fetch), /incomplete_backup/);
});
test("malformed SQL input is not executed or accepted as a backup", () => {
  const db = database("mattermost", fixture().mattermost);
  for (const text of [
    db.slice(0, -35),
    db + db,
    db + "\nDELETE FROM posts",
    db.replace("COPY public.posts", "INSERT INTO posts"),
  ])
    assert.throws(() => project(text, "mattermost", { posts: "id message" }));
});
test("inert text removes addresses, markup, secrets, query strings and trackers", () => {
  for (const s of [
    "<script>UNSAFE</script>",
    "https://example.invalid/?UNSAFE",
    "{{UNSAFE}}",
    "UNSAFE@example.invalid",
    "Bearer UNSAFE",
    "api_key: UNSAFE",
    "<style>UNSAFE</style>",
  ])
    assert.ok(!clean(s).includes("UNSAFE"));
  assert.equal(clean("<p>One &amp; two</p>"), "One & two");
});
test("rejected remote media sources are never visited", () => {
  const bucket = "pub-" + "c".repeat(32) + ".r2.dev";
  for (const s of [
    "https://example.invalid/a.png",
    "http://localhost/a.mp4",
    "data:image/png;base64,bad",
    "https://" + bucket + "/../a.png",
    "https://" + bucket + "/%2e%2e/a.png",
    "https://" + bucket + "@example.invalid/a.png",
    "https://listmonk.lazynext.com/other/x.png",
  ])
    assert.equal(mediaSource(s, bucket), null);
  assert.throws(() => mediaSource("https://" + bucket + "/postiz-backup/file.png", bucket));
});
test("no membership means no channel messages or files", async () => {
  const { env } = await setup((data) => {
    data.mattermost.channelmembers.splice(1, 1);
  });
  const b = await collect(env, tick);
  assert.deepEqual(b.counts, { posts: 2, campaigns: 2, messages: 0, media: 1 });
});
