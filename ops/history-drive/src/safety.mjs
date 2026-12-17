import { createHash } from "node:crypto";
import { Parser } from "htmlparser2";

// Exceptions and public receipts must never include upstream bodies or file paths.
export class Stop extends Error {}
export function check(ok, tag = "invalid_input") {
  if (!ok) throw new Stop(tag);
}
export const utf8 = new TextEncoder();
export const decode = (b) => new TextDecoder("utf-8", { fatal: true }).decode(b);
export const sha = (b) => createHash("sha256").update(b).digest("hex");
export const company = "support@lazynext.com";
export const folder = "Lazynext private history backups";
export const cutoff = Date.parse("2026-12-17T20:31:52Z");
export const sourceNames = ["postiz", "listmonk", "mattermost"];
export const idPattern = /^[A-Za-z0-9_-]{1,120}$/;
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function unique(array, key = "id") {
  const byID = new Map();
  for (const r of array) {
    const id = String(r[key] ?? "");
    check(idPattern.test(id) && !byID.has(id), "ambiguous_identity");
    byID.set(id, r);
  }
  return byID;
}
export function instant(v, millis = false) {
  let n;
  if (millis) {
    check(/^\d{13}$/.test(String(v)), "invalid_time");
    n = Number(v);
  } else {
    check(
      typeof v === "string" && /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d(:?\d\d)?)?$/.test(v),
      "invalid_time",
    );
    // Interpret Postiz's zone-less timestamps in the company's server time (UTC).
    let s = v.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00");
    if (!/(?:Z|[+-]\d\d:?\d\d)$/.test(s)) s += "Z";
    n = Date.parse(s);
  }
  check(Number.isFinite(n) && n >= 946684800000 && n < 4102444800000, "invalid_time");
  return n;
}
export function assetPath(path) {
  check(
    typeof path === "string" &&
      path.length > 0 &&
      path.length < 1024 &&
      !/[\0-\x1f\x7f\\?#]/.test(path) &&
      path.split("/").every((s) => s && s !== "." && s !== ".."),
    "unsafe_asset_path",
  );
  return path;
}
const hidden = new Set([
  "script",
  "noscript",
  "style",
  "head",
  "svg",
  "iframe",
  "template",
  "object",
  "canvas",
  "form",
]);
const blocks = new Set([
  "p",
  "div",
  "br",
  "li",
  "td",
  "tr",
  "blockquote",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
]);
const danger =
  /\b(?:api[ _-]?key|password|passphrase|passcode|secret|credential|authorization|refresh[_-]?token|access[_-]?token|token|webhook|otp|sessionid)\b\s*(?:=|:|\bis\b)\s*\S+|\bBearer\s+\S+|(?:gh[pousr]_|github_pat_|xox[baprs]-|sk-(?:live|test|proj)-|AKIA|lzk_|AGE-SECRET-KEY-|-----BEGIN )[^\s]*|[A-Za-z0-9_+/=-]{33,}|(?<!\d)\d{6,}(?!\d)/gi;
export function clean(value, media = null) {
  if (value == null || value === "") return "";
  check(typeof value === "string" && value.length <= 1_500_000, "field_too_large");
  let text = "",
    depth = 0;
  const parser = new Parser(
    {
      onopentag(name, attrs) {
        if (hidden.has(name)) depth++;
        if (depth) return;
        if (blocks.has(name)) text += "\n";
        if (name === "li") text += "• ";
        if (
          media &&
          ["img", "video", "source"].includes(name) &&
          attrs.src &&
          ![attrs.width, attrs.height].some((v) => /^[01](px)?$/.test(v ?? ""))
        )
          media(attrs.src);
      },
      ontext(s) {
        if (!depth) text += s;
      },
      onclosetag(name) {
        if (hidden.has(name)) depth = Math.max(0, depth - 1);
        if (!depth && blocks.has(name)) text += "\n";
      },
    },
    { decodeEntities: true },
  );
  parser.end(value);
  return text
    .normalize("NFC")
    .replace(/[\x00-\x08\x0b-\x1f\x7f\p{Cf}]/gu, "")
    .replace(/\{\{[\s\S]*?\}\}/g, "[placeholder]")
    .replace(
      /(?:\b(?:[a-z][a-z\d+.-]{1,15}:\/\/|data:|javascript:|mailto:)|(?<!:)\/\/(?=\w))[^\s<>"']+/gi,
      "[link removed]",
    )
    .replace(/[\w.!#$%&'*+/=?^{}|~-]+@[\w.-]+\.[\w-]+/gi, "[address removed]")
    .replace(danger, "[private detail removed]")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
export function streamOf(iterable) {
  const it = iterable[Symbol.asyncIterator]();
  return new ReadableStream({
    async pull(ctrl) {
      const part = await it.next();
      if (part.done) ctrl.close();
      else ctrl.enqueue(part.value);
    },
    async cancel() {
      if (it.return) await it.return();
    },
  });
}
export async function* chunks(stream) {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value?.length) yield value;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
export async function bounded(stream, cap) {
  const parts = [];
  let size = 0;
  for await (const block of chunks(stream)) {
    size += block.length;
    check(size <= cap, "data_too_large");
    parts.push(block);
  }
  const bytes = new Uint8Array(size);
  let i = 0;
  for (const b of parts) {
    bytes.set(b, i);
    i += b.length;
  }
  return bytes;
}
