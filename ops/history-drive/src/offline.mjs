import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { blocks, Destination } from "./drive.mjs";
import { check, decode, utf8 } from "./safety.mjs";

const offlineURL = "https://lazynext-history-drive.dry-hall-6a50.workers.dev/v1/offline";
const batchPattern = /^run-[1-9]\d{0,21}-[1-9]\d{0,5}$/;
const dayPattern = /^\d{4}-\d\d-\d\d$/;
const ageHeader = "age-encryption.org/v1\n";
const offlineHeaders = {
  "Cache-Control": "private, no-store, no-transform",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'",
  "Referrer-Policy": "no-referrer",
};

// The separate local signing key never decrypts a file. The company
// recovery key is never available to this Worker or the network client.
async function verifyDevice(req, enrollment, now) {
  check(req.method === "POST" && req.url === offlineURL && (!req.body || req.headers.get("content-length") === "0") &&
    !req.headers.has("transfer-encoding") && !req.headers.has("range") &&
    (req.headers.get("content-length") ?? "0") === "0", "request");
  const match = /^([a-f0-9]{64}):(\d{10})$/.exec(enrollment ?? "");
  check(match, "disabled");
  const floor = Number(match[2]) * 1000;
  const auth = /^Device (\d{10})\.([a-f0-9]{32})\.([a-z0-9-]{1,40})\.([a-f0-9]{128})$/.exec(
    req.headers.get("authorization") ?? "",
  );
  check(auth && Math.abs(now - Number(auth[1]) * 1000) <= 60000, "expired");
  const [, stamp, nonce, target, signature] = auth;
  const key = await crypto.subtle.importKey("raw", Buffer.from(match[1], "hex"), "Ed25519", false, ["verify"]);
  const text = ["history-offline-v1", "POST", offlineURL, stamp, nonce, target].join("\n");
  check(await crypto.subtle.verify("Ed25519", key, Buffer.from(signature, "hex"), utf8.encode(text)), "signature");
  if (dayPattern.test(target)) {
    const start = Date.parse(target + "T00:00:00Z");
    check(Number.isFinite(start) && new Date(start).toISOString().slice(0, 10) === target &&
      start <= now && start + 86400000 > floor, "day");
    return { start: Math.max(start, floor), end: start + 86400000 };
  }
  check(batchPattern.test(target), "batch");
  return { batch: target, start: floor, end: now + 60000 };
}

function offlineReceipt(f, folder, range) {
  const p = f.appProperties;
  const at = Date.parse(f.createdTime);
  const size = Number(f.size);
  check(f.ownedByMe === true && f.trashed === false && f.shared === false && !f.driveId &&
    f.parents?.length === 1 && f.parents[0] === folder && f.mimeType === "application/octet-stream" &&
    p?.format === "tar-age-v1" && batchPattern.test(p.lazynextBatch) &&
    (p.complete === "yes" || p.complete === "no") && at >= range.start && at < range.end &&
    Number.isSafeInteger(size) && size > 1024 && size < 3 * 2 ** 30 &&
    /^[0-9a-f]{64}$/.test(f.sha256Checksum), "unrecognized");
  const complete = p.complete === "yes";
  const name = /^Lazynext history (\d{4}-\d\d-\d\d) (run-\d+-\d+)( incomplete)?\.tar\.age$/.exec(f.name);
  check(name && name[2] === p.lazynextBatch && Boolean(name[3]) === !complete, "wrong_name");
  return { batch: p.lazynextBatch, at, bytes: size, sha256: f.sha256Checksum, complete };
}

async function lookupSealed(d, folder, range) {
  // The folder identifier is validated in Destination. Dates and batch IDs
  // are constructed here. There is no generic query or arbitrary file ID.
  const iso = (t) => new Date(t).toISOString();
  const filter = range.batch
    ? "appProperties has { key='lazynextBatch' and value='" + range.batch + "' }"
    : "createdTime >= '" + iso(range.start) + "' and createdTime < '" + iso(range.end) + "'";
  const query = "'" + folder + "' in parents and trashed = false and " +
    "appProperties has { key='format' and value='tar-age-v1' } and " + filter;
  const files = [];
  let pageToken;
  do {
    const result = await d.json("files", {
      q: query, spaces: "drive", pageSize: range.batch ? "2" : "100",
      fields: "nextPageToken,incompleteSearch,files(id,name,createdTime,mimeType,ownedByMe,shared,trashed,driveId,parents,sha256Checksum,size,appProperties)",
      ...(pageToken ? { pageToken } : {}),
    });
    check(!result.incompleteSearch && Array.isArray(result.files), "incomplete_search");
    files.push(...result.files);
    pageToken = result.nextPageToken;
    check(files.length <= 500 && (!pageToken || (!range.batch && result.files.length)), "too_many");
  } while (pageToken);
  return files;
}

async function* checkedBytes(d, f, folder, range, metadata) {
  const data = await d.request("https://www.googleapis.com/drive/v3/files/" + f.id + "?alt=media");
  check(data.status === 200 && data.body, "download");
  const hash = createHash("sha256");
  let count = 0;
  let last;
  for await (const part of blocks(data.body, metadata.bytes)) {
    if (!count) check(decode(part.subarray(0, ageHeader.length)) === ageHeader, "not_sealed");
    hash.update(part);
    count += part.length;
    if (last) yield last;
    last = part;
  }
  check(count === metadata.bytes && hash.digest("hex") === metadata.sha256, "integrity");
  const after = await d.privateItem(f.id);
  check(after.name === f.name && JSON.stringify(offlineReceipt(after, folder, range)) === JSON.stringify(metadata), "changed");
  await d.lockedFolder();
  // A client cannot finish a download before the second ownership check.
  yield last;
}

export async function offlineRequest(req, env, transport = fetch, now = Date.now()) {
  let range;
  try {
    range = await verifyDevice(req, env.OFFLINE_READER, now);
  } catch {
    return new Response("Not found", { status: 404, headers: offlineHeaders });
  }
  try {
    const auth = JSON.parse(env.HISTORY_CONNECTION);
    const d = await new Destination(auth.folder, transport).connect(auth);
    const files = await lookupSealed(d, auth.folder, range);
    if (!range.batch) {
      const entries = files.map((f) => offlineReceipt(f, auth.folder, range));
      check(new Set(entries.map((r) => r.batch)).size === entries.length, "duplicate");
      return Response.json({ entries }, { headers: offlineHeaders });
    }
    check(files.length === 1, "absent");
    const f = await d.privateItem(files[0].id);
    const metadata = offlineReceipt(f, auth.folder, range);
    check(metadata.batch === range.batch && metadata.complete, "wrong_batch");
    const it = checkedBytes(d, f, auth.folder, range, metadata);
    const stream = new ReadableStream({
      async pull(controller) {
        try {
          const { done, value } = await it.next();
          if (done) controller.close();
          else controller.enqueue(value);
        } catch {
          controller.error(new Error("Transfer incomplete"));
        }
      },
      async cancel() { await it.return(); },
    });
    return new Response(stream, { headers: { ...offlineHeaders, "Content-Type": "application/octet-stream" } });
  } catch {
    return new Response("Unavailable", { status: 503, headers: offlineHeaders });
  }
}
