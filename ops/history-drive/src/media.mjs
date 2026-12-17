import { assetPath, check, chunks, cutoff, uuidPattern } from "./safety.mjs";
import { matched } from "./input-tar.mjs";

const ext = Object.freeze({
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/heic": "heic",
  "image/bmp": "bmp",
  "image/tiff": "tiff",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "video/mpeg": "mpeg",
  "video/x-msvideo": "avi",
  "video/x-matroska": "mkv",
  "video/3gpp": "3gp",
});
export function format(name, mime) {
  const fromName = name.split(".").pop().toLowerCase();
  return (
    ext[mime?.split(";")[0].toLowerCase()] ||
    (fromName === "jpeg" ? "jpg" : Object.values(ext).includes(fromName) ? fromName : null)
  );
}
function r2(path, name = path) {
  assetPath(path);
  check(
    !/(?:^|\/)(?:[a-z]+-(?:backup|boot)|sealed-v1|private|credentials|logs)(?:\/|$)/i.test(path),
    "invalid_asset_location",
  );
  return { type: "bucket", key: "r2/" + path, path, name };
}
export function mediaSource(url, origin) {
  if (typeof url !== "string" || url.length > 2048 || /[\\\x00-\x1f]|%(?:2e|2f|5c)|\.\.\//i.test(url))
    return null;
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (
    u.protocol !== "https:" ||
    u.port ||
    u.username ||
    u.password ||
    ![
      origin,
      "ai-company.lazynext.com",
      "ai-company-os.dry-hall-6a50.workers.dev",
      "listmonk.lazynext.com",
    ].includes(u.hostname)
  )
    return null;
  let path;
  try {
    path = assetPath(decodeURIComponent(u.pathname.slice(1)));
  } catch {
    return null;
  }
  if (u.hostname === origin && format(path, "") && /^[\w./ -]+$/.test(path)) return r2(path);
  if (
    ["ai-company.lazynext.com", "ai-company-os.dry-hall-6a50.workers.dev"].includes(u.hostname) &&
    path.startsWith("media/") &&
    uuidPattern.test(path.slice(6))
  )
    return r2(path);
  if (
    u.hostname === "listmonk.lazynext.com" &&
    /^uploads\/[a-zA-Z0-9_-][a-zA-Z0-9_. -]{0,240}$/.test(path) &&
    format(path, "") &&
    !u.search
  ) {
    return { type: "campaign", key: "campaign/" + path, path, name: path };
  }
  return null;
}
export function chatSource(path, meta) {
  assetPath(path);
  const size = Number(meta.size);
  check(Number.isSafeInteger(size) && size > 0 && size <= 2 ** 31, "chat_file_size");
  const extension = format(path, meta.mimetype);
  check(extension && !path.startsWith("files/"), "chat_format");
  return { type: "chat", key: "chat/" + path, path: "files/" + path, size, extension };
}
export async function library(bucket, bundle) {
  let cursor;
  const seen = new Set();
  do {
    const page = await bucket.list({ prefix: "media/", limit: 500, cursor });
    for (const f of page.objects) {
      if (!f.key.startsWith("media/") || !uuidPattern.test(f.key.slice(6))) continue;
      const at = new Date(f.uploaded).getTime();
      check(Number.isFinite(at) && at <= bundle.now + 300_000, "library_time");
      if (at < cutoff) continue;
      bundle.file(null, r2(f.key));
    }
    if (!page.truncated) break;
    check(page.cursor && !seen.has(page.cursor) && seen.size < 160, "library_pagination");
    cursor = page.cursor;
    seen.add(cursor);
  } while (cursor);
}
export async function prepareFiles(env, bundle) {
  let total = 0;
  for (const f of bundle.files.values()) {
    if (f.type === "bucket") {
      const head = await env.MEDIA.head(f.path);
      if (head) {
        f.etag = head.etag;
        f.size = head.size;
        f.extension = format(f.name, head.httpMetadata?.contentType);
      }
    } else if (f.type === "campaign") {
      // Only static files at the company's upload path. No article URLs,
      // tracking links, third-party servers, redirects or login credentials.
      const head = await readCampaignFile(f, "HEAD");
      if (head.status === 200) {
        f.size = Number(head.headers.get("content-length"));
        f.etag = head.headers.get("etag");
        f.extension = format(f.path, head.headers.get("content-type"));
      }
    }
    if (
      !Number.isSafeInteger(f.size) ||
      f.size < 8 ||
      !f.extension ||
      !Object.values(ext).includes(f.extension)
    ) {
      f.missing = true;
      bundle.missing.add("media_unavailable");
      continue;
    }
    f.archiveName = "Attachments/" + String(f.number).padStart(6, "0") + "." + f.extension;
    total += f.size;
  }
  check(total <= 2 ** 31, "archive_limit");
  if (bundle.chatFiles.size) {
    const file = await env.MEDIA.head("mattermost-backup/files-latest.tgz");
    check(
      file &&
        file.size > 32 &&
        Math.abs(new Date(file.uploaded).getTime() - bundle.asOf.mattermost) < 300_000,
      "unpaired_chat",
    );
    bundle.chatETag = file.etag;
  }
}
async function readCampaignFile(f, method) {
  check(f.path.startsWith("uploads/") && f.path.split("/").length === 2, "media_path");
  const url = "https://listmonk.lazynext.com/uploads/" + encodeURIComponent(f.path.slice(8));
  return fetch(url, { method, redirect: "manual", signal: AbortSignal.timeout(45000) });
}
export async function* fileStreams(env, bundle) {
  for (const f of bundle.files.values()) {
    if (f.missing || f.type === "chat") continue;
    if (f.type === "bucket") {
      const file = await env.MEDIA.get(f.path, { onlyIf: { etagMatches: f.etag } });
      check(file?.body && file.etag === f.etag && file.size === f.size, "changed_media");
      yield { file: f, bytes: chunks(file.body) };
    } else {
      const res = await readCampaignFile(f, "GET");
      check(
        res.status === 200 &&
          (!f.etag || res.headers.get("etag") === f.etag) &&
          Number(res.headers.get("content-length")) === f.size,
        "changed_upload",
      );
      yield { file: f, bytes: chunks(res.body) };
    }
  }
  if (bundle.chatFiles.size) {
    const data = await env.MEDIA.get("mattermost-backup/files-latest.tgz", {
      onlyIf: { etagMatches: bundle.chatETag },
    });
    check(data?.body && data.etag === bundle.chatETag, "changed_chat");
    const stream = data.body.pipeThrough(new DecompressionStream("gzip"));
    for await (const { meta, bytes } of matched(stream, bundle.chatFiles)) {
      const file = bundle.files.get(meta.key);
      if (!file.missing) yield { file, bytes };
      else
        for await (const _ of bytes) {
          /* skip */
        }
    }
  }
}
