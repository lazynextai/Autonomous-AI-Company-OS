import { check, chunks, decode } from "./safety.mjs";

// No extraction to disk. Skip unreferenced data in bounded chunks. The caller
// supplies an exact list of approved attachment paths, never a directory prefix.
class Reader {
  constructor(input) {
    this.iterator = chunks(input);
    this.block = null;
    this.total = 0;
  }
  async fill() {
    if (!this.block?.length) {
      const step = await this.iterator.next();
      if (step.done) return false;
      this.block = step.value;
      this.total += this.block.length;
      check(this.total <= 2 ** 32, "attachment_source_limit");
    }
    return true;
  }
  async *read(length) {
    while (length > 0) {
      check(await this.fill(), "truncated_attachment_source");
      const n = Math.min(this.block.length, length);
      const part = this.block.subarray(0, n);
      this.block = this.block.subarray(n);
      length -= n;
      yield part;
    }
  }
  async skip(n) {
    for await (const _ of this.read(n)) {
      /* discard */
    }
  }
  async bytes(n) {
    check(n <= 65536, "extension_size");
    const bytes = new Uint8Array(n);
    let offset = 0;
    for await (const part of this.read(n)) {
      bytes.set(part, offset);
      offset += part.length;
    }
    return bytes;
  }
  async finish() {
    while (await this.fill()) {
      check(
        this.block.every((x) => !x),
        "trailing_attachment_source",
      );
      this.block = null;
    }
  }
}
function cstr(b) {
  const end = b.indexOf(0);
  return decode(end === -1 ? b : b.subarray(0, end));
}
function octal(b) {
  const s = cstr(b).trim();
  check(/^[0-7]{1,12}$/.test(s), "invalid_tar_number");
  return parseInt(s, 8);
}
function extendedPath(kind, bytes) {
  if (kind === "L") return cstr(bytes);
  let start = 0,
    path = null;
  while (start < bytes.length) {
    const space = bytes.indexOf(32, start);
    check(space > start && space - start < 10, "tar_extension");
    const len = Number(decode(bytes.subarray(start, space)));
    check(
      Number.isSafeInteger(len) &&
        len > space - start + 1 &&
        start + len <= bytes.length &&
        bytes[start + len - 1] === 10,
      "tar_length",
    );
    const pair = decode(bytes.subarray(space + 1, start + len - 1));
    if (pair.startsWith("path=")) path = pair.slice(5);
    check(!/^(size|GNU\.sparse|linkpath)/.test(pair), "invalid_tar_entry");
    start += len;
  }
  return path;
}
export async function* matched(stream, wanted) {
  const src = new Reader(stream);
  const remaining = new Set(wanted.keys());
  let longName = null;
  try {
    for (let i = 0; i <= 100000; i++) {
      const h = await src.bytes(512);
      if (h.every((x) => !x)) {
        check((await src.bytes(512)).every((x) => !x) && !longName, "invalid_tar_end");
        await src.finish();
        check(remaining.size === 0, "attachment_not_found");
        return;
      }
      const checksum = h.reduce((sum, value, j) => sum + (j >= 148 && j < 156 ? 32 : value), 0);
      check(checksum === octal(h.subarray(148, 156)), "invalid_tar_header");
      const type = String.fromCharCode(h[156] || 48);
      const size = octal(h.subarray(124, 136));
      check(size <= 2 ** 31, "oversize_attachment");
      if (type === "L" || type === "x") {
        check(!longName && size <= 65536, "invalid_tar_extension");
        longName = extendedPath(type, await src.bytes(size));
      } else {
        const prefix = cstr(h.subarray(257, 263)) === "ustar" ? cstr(h.subarray(345, 500)) : "";
        const name = longName || (prefix ? prefix + "/" : "") + cstr(h.subarray(0, 100));
        longName = null;
        if (wanted.has(name)) {
          const meta = wanted.get(name);
          check(remaining.delete(name) && type === "0" && size === meta.size, "invalid_chat_attachment");
          yield { meta, bytes: src.read(size) };
        } else {
          await src.skip(size);
        }
      }
      await src.skip((512 - (size % 512)) % 512);
    }
    check(false, "file_count");
  } finally {
    await src.iterator.return();
  }
}
