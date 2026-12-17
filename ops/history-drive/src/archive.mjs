import { Encrypter } from "age-encryption";
import { check, decode, sha, streamOf, utf8 } from "./safety.mjs";
import { fileStreams, prepareFiles } from "./media.mjs";

const pad = (n) => (512 - (n % 512)) % 512;
function header(name, size, now) {
  // Generated ASCII names only. Never write original filenames or tar metadata.
  check(/^(?:History\.txt|Records\.json|Attachments\/[0-9]{6}\.[a-z0-9]{2,6})$/.test(name), "member_name");
  const out = new Uint8Array(512);
  const put = (n, s) => out.set(utf8.encode(s), n);
  const oct = (n, digits = 11) => n.toString(8).padStart(digits, "0") + "\0";
  put(0, name);
  put(100, "0000600\0");
  put(108, "0000000\0");
  put(116, "0000000\0");
  put(124, oct(size));
  put(136, oct(Math.floor(now / 1000)));
  put(148, "        ");
  put(156, "0");
  put(257, "ustar\0");
  put(263, "00");
  put(
    148,
    oct(
      out.reduce((s, v) => s + v, 0),
      6,
    ) + " ",
  );
  return out;
}
function textDocuments(b) {
  const when = new Date(b.now).toISOString();
  const available = new Map([...b.files.values()].map((f) => [f.number, f.archiveName ?? "Unavailable"]));
  const entries = b.entries.map((item) => ({
    ...item,
    attachments: item.attachments.map((n) => available.get(n)),
  }));
  const summary = {
    format: "Lazynext private history",
    version: 1,
    createdAt: when,
    sources: Object.fromEntries(Object.entries(b.asOf).map(([k, t]) => [k, new Date(t).toISOString()])),
    limitations: [...b.missing].sort(),
    entries,
    files: [...b.files.values()]
      .filter((f) => !f.missing)
      .map((f) => ({ name: f.archiveName, bytes: f.size })),
  };
  const lines = [
    "Lazynext company history",
    when,
    "",
    "Read-only copies of company posts, email campaigns and company-channel messages.",
    "Open the Attachments folder for saved pictures and videos.",
    "Drafts are inactive. This copy cannot publish a post or send a message.",
    "Dates show saved records. A status does not prove delivery.",
    "Private chats, deleted items, contact lists and sign-in settings are excluded.",
    "Links are inactive and email formatting is removed.",
    b.missing.size ? "Some files could not be included. Keep earlier backups." : "",
    "",
    ...entries.map((r) =>
      [
        "────────────────────────────────────────",
        [
          r.kind === "post" ? "Post" : r.kind === "campaign" ? "Email campaign" : "Team chat",
          r.channel,
          r.status,
          r.date,
        ]
          .filter(Boolean)
          .join("   ·   "),
        r.title,
        "",
        r.text,
        ...r.attachments,
        "",
      ].join("\n"),
    ),
  ];
  return [
    ["History.txt", utf8.encode(lines.join("\n"))],
    ["Records.json", utf8.encode(JSON.stringify(summary))],
  ];
}

export function looksLikeMedia(kind, bytes) {
  const at = (n, t) =>
    bytes.length >= n + t.length && [...t].every((c, i) => bytes[n + i] === c.charCodeAt(0));
  switch (kind) {
    case "png":
      return at(0, "\x89PNG\r\n\x1a\n");
    case "jpg":
      return at(0, "\xff\xd8\xff");
    case "gif":
      return at(0, "GIF87a") || at(0, "GIF89a");
    case "webp":
      return at(0, "RIFF") && at(8, "WEBP");
    case "mov":
    case "mp4":
    case "3gp":
    case "avif":
    case "heic":
      return at(4, "ftyp") || (kind === "mov" && (at(4, "moov") || at(4, "mdat")));
    case "webm":
    case "mkv":
      return at(0, "\x1a\x45\xdf\xa3");
    case "avi":
      return at(0, "RIFF") && at(8, "AVI ");
    case "bmp":
      return at(0, "BM");
    case "mpeg":
      return at(0, "\0\0\x01");
    case "tiff":
      return at(0, "II\x2a\0") || at(0, "MM\0\x2a");
    default:
      return false;
  }
}
async function* archive(env, b, docs) {
  for (const [name, data] of docs) {
    yield header(name, data.length, b.now);
    yield data;
    if (pad(data.length)) yield new Uint8Array(pad(data.length));
  }
  const seen = new Set();
  for await (const { file, bytes } of fileStreams(env, b)) {
    check(!seen.has(file.number), "duplicate_file");
    seen.add(file.number);
    yield header(file.archiveName, file.size, b.now);
    const mark = new Uint8Array(Math.min(12, file.size));
    let n = 0;
    for await (const chunk of bytes) {
      if (n < mark.length) mark.set(chunk.subarray(0, mark.length - n), n);
      n += chunk.length;
      check(n <= file.size, "oversize_file");
      yield chunk;
    }
    check(n === file.size && looksLikeMedia(file.extension, mark), "invalid_file");
    if (pad(n)) yield new Uint8Array(pad(n));
  }
  check(seen.size === [...b.files.values()].filter((f) => !f.missing).length, "missing_files");
  yield new Uint8Array(1024);
}

export async function seal(env, bundle) {
  const recipient = env.RECIPIENT?.trim();
  check(
    /^age1pq[0-9a-z]{1800,2100}$/.test(recipient) && sha(recipient) === env.RECIPIENT_SHA256,
    "recovery_key_mismatch",
  );
  await prepareFiles(env, bundle);
  const docs = textDocuments(bundle);
  const inputs = [
    ...docs.map(([, b]) => b.length),
    ...[...bundle.files.values()].filter((f) => !f.missing).map((f) => f.size),
  ];
  const rawSize = inputs.reduce((n, size) => n + 512 + size + pad(size), 1024);
  const enc = new Encrypter();
  enc.addRecipient(recipient);
  const stream = await enc.encrypt(streamOf(archive(env, bundle, docs)));
  const size = stream.size(rawSize);
  check(size > rawSize, "cipher_size");
  return { stream, size, complete: bundle.missing.size === 0 };
}
