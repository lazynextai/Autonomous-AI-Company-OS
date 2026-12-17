import { gzipSync } from "node:zlib";
import { Buffer } from "node:buffer";
import { generateHybridIdentity, identityToRecipient } from "age-encryption";
import { sha, folder, company, utf8 } from "../src/safety.mjs";

export const tick = Date.parse("2026-12-18T02:00:00Z");
export const date = "2026-12-18 01:40:00+00";
export const folderId = "examplePrivateFolder",
  fileId = "exampleHistoryCopy";
const origin = "pub-" + "4".repeat(32) + ".r2.dev";
const u = "de0ebba5-652e-417f-8a48-5efebf1cdadc";
export const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
export const video = Buffer.concat([
  Buffer.from("\0\0\0\x18ftypmp42"),
  Buffer.alloc(4 * 1024 * 1024 + 549, 0x35),
]);
const scalar = (x) =>
  x === null ? "\\N" : String(x).replaceAll("\\", "\\\\").replaceAll("\n", "\\n").replaceAll("\t", "\\t");
export function database(db, groups) {
  return [
    "--",
    "-- PostgreSQL database cluster dump",
    "--",
    "\\connect " + db,
    ...Object.entries(groups).map(([name, [cols, ...rows]]) =>
      [
        "COPY public." + name + " (" + cols.split(" ").join(", ") + ") FROM stdin;",
        ...rows.map((r) => r.map(scalar).join("\t")),
        "\\.",
      ].join("\n"),
    ),
    "-- PostgreSQL database cluster dump complete",
    "--",
    "",
  ].join("\n");
}
export function fixture() {
  return {
    postiz: {
      organization: ["id name deletedat", ["org", "Lazynext", null], ["outside", "Outside", null]],
      user: ["id email activated deletedat", ["owner", "support@lazynext.com", "t", null]],
      userorganization: ["userid organizationid role disabled", ["owner", "org", "SUPERADMIN", "f"]],
      integration: ["id organizationid provideridentifier", ["i", "org", "bluesky"]],
      post: [
        "id organizationid integrationid state deletedat createdat updatedat publishdate title content image",
        [
          "one",
          "org",
          "i",
          "PUBLISHED",
          null,
          date,
          date,
          date,
          "A post",
          "Public text",
          JSON.stringify([{ id: "img" }]),
        ],
        ["two", "org", "i", "DRAFT", null, date, date, date, null, "Draft text", null],
        ["three", "org", "i", "PUBLISHED", date, date, date, date, null, "DELETED", null],
        ["four", "outside", null, "DRAFT", null, date, date, date, null, "OTHER_ORG", null],
      ],
      media: [
        "id organizationid deletedat createdat path",
        ["img", "org", null, date, "https://" + origin + "/one.png"],
      ],
    },
    listmonk: {
      users: ["username type status", ["admin", "user", "enabled"]],
      campaigns: [
        "id uuid status created_at updated_at name subject body",
        [
          "1",
          u,
          "draft",
          date,
          date,
          "News",
          "Draft mail",
          "<div>Draft content</div><script>TRACKING</script>{{ recipient }}",
        ],
        [
          "2",
          u.replace(/^d/, "a"),
          "finished",
          date,
          date,
          "More",
          "Finished",
          "body\nHello\nprivate@example.invalid",
        ],
        ["3", u.replace(/^d/, "b"), "cancelled", date, date, "Cancelled", "CANCELLED", "Excluded"],
      ],
      media: ["id filename created_at"],
      campaign_media: ["campaign_id media_id filename"],
    },
    mattermost: {
      teams: ["id name deleteat", ["team", "lazynext", 0]],
      channels: [
        "id teamid type deleteat shared name",
        ["channel", "team", "O", 0, null, "Town Square"],
        ["secret", "team", "P", 0, null, "Private"],
        ["dm", "", "D", 0, null, "Direct"],
        ["joined", "team", "O", 0, "t", "Shared"],
      ],
      users: ["id deleteat remoteid", ["author", 0, null]],
      teammembers: ["teamid userid deleteat", ["team", "author", 0]],
      channelmembers: [
        "channelid userid",
        ...["channel", "secret", "dm", "joined"].map((c) => [c, "author"]),
      ],
      posts: [
        "id channelid userid deleteat type rootid remoteid createat updateat message fileids",
        [
          "m1",
          "channel",
          "author",
          0,
          "",
          "",
          null,
          tick,
          tick,
          "Public team message",
          JSON.stringify(["movie"]),
        ],
        ["m2", "channel", "author", 0, "", "m1", null, tick, tick, "Reply", null],
        ["m3", "channel", "author", 5, "", "", null, tick, tick, "DELETED", null],
        ["m4", "secret", "author", 0, "", "", null, tick, tick, "PRIVATE_CHAT", null],
        ["m5", "dm", "author", 0, "", "", null, tick, tick, "DIRECT_CHAT", null],
        ["m6", "joined", "author", 0, "", "", null, tick, tick, "SHARED_CHAT", null],
        ["m7", "channel", "author", 0, "system_join", "", null, tick, tick, "SYSTEM", null],
        ["m8", "channel", "author", 0, "", "m3", null, tick, tick, "DELETED_PARENT", null],
      ],
      fileinfo: [
        "id postid deleteat channelid remoteid archived mimetype size path",
        ["movie", "m1", 0, "channel", null, "f", "video/mp4", video.length, "day/movie.mp4"],
        ["other", "m4", 0, "secret", null, "f", "image/png", 25, "day/secret.png"],
      ],
    },
  };
}
export function tarEntry(path, b, type = "0") {
  const h = Buffer.alloc(512);
  h.write(path);
  h.write("0000600\0", 100);
  h.write(b.length.toString(8).padStart(11, "0"), 124);
  h.write("        ", 148);
  h.write(type, 156);
  h.write("ustar\0", 257);
  h.write(
    h
      .reduce((a, b) => a + b, 0)
      .toString(8)
      .padStart(6, "0") + "\0 ",
    148,
  );
  return Buffer.concat([h, b, Buffer.alloc((512 - (b.length % 512)) % 512)]);
}
export function sourceFiles() {
  return gzipSync(
    Buffer.concat([
      tarEntry("files/day/secret.png", Buffer.from("PRIVATE_ATTACHMENT")),
      tarEntry("files/day/movie.mp4", video),
      Buffer.alloc(1024),
    ]),
  );
}
export function untar(bytes) {
  const files = {};
  for (let i = 0; i < bytes.length; ) {
    const h = bytes.subarray(i, i + 512);
    if (h.every((n) => !n)) break;
    const name = Buffer.from(h.subarray(0, 100)).toString().split("\0")[0];
    const n = parseInt(Buffer.from(h.subarray(124, 135)).toString(), 8);
    files[name] = Buffer.from(bytes.subarray(i + 512, i + 512 + n));
    i += 512 + Math.ceil(n / 512) * 512;
  }
  return files;
}
export async function setup(change = () => {}) {
  const input = fixture();
  change(input);
  const identity = await generateHybridIdentity(),
    recipient = await identityToRecipient(identity);
  const blobs = new Map(
    Object.entries(input).map(([k, v]) => [k + "-backup/latest.sql.gz", gzipSync(database(k, v))]),
  );
  blobs.set("mattermost-backup/files-latest.tgz", sourceFiles());
  blobs.set("one.png", png);
  const times = new Map();
  const head = async (key) => {
    const b = blobs.get(key);
    return b
      ? { size: b.length, uploaded: new Date(times.get(key) ?? tick), etag: sha(b), key, httpMetadata: {} }
      : null;
  };
  const bucket = {
    head,
    async get(key, opt) {
      const meta = await head(key);
      if (!meta || meta.etag !== opt.onlyIf.etagMatches) return null;
      return { ...meta, body: new Response(blobs.get(key)).body };
    },
    async list() {
      return { objects: [], truncated: false };
    },
  };
  const db = {
    prepare(sql) {
      if (!/^SELECT /.test(sql) || sql.includes(";")) throw Error("non-read query");
      return {
        bind() {
          return { all: async () => ({ success: true, results: [], meta: { rows_written: 0 } }) };
        },
      };
    },
  };
  const auth = {
    client_id: "1234567890-fictional.apps.googleusercontent.com",
    refresh_token: "synthetic",
    client_secret: "test-only",
    scope: "https://www.googleapis.com/auth/drive.file",
    folder: folderId,
  };
  return {
    identity,
    blobs,
    times,
    env: {
      RECIPIENT: recipient,
      RECIPIENT_SHA256: sha(recipient),
      MEDIA: bucket,
      DB: db,
      CHAT_TEAM: sha("team"),
      MAIL_OWNER: sha("admin"),
      MEDIA_ORIGIN: origin,
      HISTORY_CONNECTION: JSON.stringify(auth),
    },
  };
}

export function google(options = {}) {
  const permissionId = "10123456789";
  const user = { emailAddress: company, permissionId };
  const headers = { ownedByMe: true, trashed: false, shared: false, owners: [user] };
  const drive = { calls: [], uploads: 0, offset: 0, stored: null, file: null };
  const ok = (body) => Response.json(body);
  drive.fetch = async (target, opts = {}) => {
    const url = new URL(target);
    const k = url.pathname.replace(/^\/drive\/v3\//, "");
    if (opts.redirect !== "manual") throw Error("redirect");
    drive.calls.push([k, opts.method || "GET"]);
    if (url.host === "oauth2.googleapis.com" && k === "/token")
      return ok({
        token_type: "Bearer",
        expires_in: 3599,
        access_token: "fake-token-for-testing-only",
        scope: options.scope ?? "https://www.googleapis.com/auth/drive.file",
      });
    if (url.host !== "www.googleapis.com" || !opts.headers.get("Authorization"))
      throw Error("untrusted origin");
    if (k === "about")
      return ok({
        user: { ...user, ...options.user },
        storageQuota: { limit: options.limit ?? "999999999", usage: "0" },
      });
    if (k === "files/" + folderId)
      return ok({
        ...headers,
        id: folderId,
        name: folder,
        parents: ["root"],
        appProperties: { use: "lazynext-private-history-v1" },
        mimeType: "application/vnd.google-apps.folder",
        ...options.folder,
      });
    if (k.endsWith("/permissions"))
      return ok({
        permissions: [
          { id: permissionId, type: "user", role: "owner", emailAddress: company },
          ...(options.extra ? [{ type: "anyone", role: "reader" }] : []),
        ],
        ...options.permissions,
      });
    if (k === "files") return ok({ files: drive.file ? [{ id: fileId }] : [] });
    if (k === "/upload/drive/v3/files" && opts.method === "POST") {
      drive.uploads++;
      drive.meta = JSON.parse(opts.body);
      drive.expected = +opts.headers.get("X-Upload-Content-Length");
      drive.slices = [];
      return new Response(null, {
        headers: {
          location: options.location || "https://www.googleapis.com/upload/drive/v3/files?upload_id=fixture",
        },
      });
    }
    if (k === "/upload/drive/v3/files" && opts.method === "PUT") {
      if (
        opts.headers.get("Content-Range") !==
        "bytes " + drive.offset + "-" + (drive.offset + opts.body.length - 1) + "/" + drive.expected
      )
        throw Error("wrong offset");
      drive.slices.push(Buffer.from(opts.body));
      drive.offset += opts.body.length;
      if (drive.offset < drive.expected)
        return new Response(null, {
          status: 308,
          headers: { Range: "bytes=0-" + (drive.offset - (options.short ? 3 : 1)) },
        });
      drive.stored = Buffer.concat(drive.slices);
      drive.file = {
        ...headers,
        ...drive.meta,
        id: fileId,
        size: String(drive.offset),
        sha256Checksum: options.sha || sha(drive.stored),
        ...options.file,
      };
      return ok({ id: fileId });
    }
    if (k === "files/" + fileId && url.searchParams.get("alt") === "media") {
      const data = Buffer.from(drive.stored);
      if (options.damage) data[234] ^= 1;
      return new Response(data);
    }
    if (k === "files/" + fileId) return ok(drive.file);
    throw Error("unexpected request");
  };
  return drive;
}
