import { check, bounded, decode, sourceNames, utf8 } from "./safety.mjs";

// A PostgreSQL dump is untrusted input. Interpret only its tab-separated COPY
// blocks and never start a database or run any SQL from the file.
function field(value) {
  if (value === "\\N") return null;
  check(value != null && !value.includes("\0"), "missing_column");
  const ctl = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\\": "\\" };
  return value.replace(/\\(x[a-fA-F0-9]{1,2}|[0-7]{1,3}|.)/g, (_, v) => {
    if (Object.hasOwn(ctl, v)) return ctl[v];
    if (/^[0-7]/.test(v) || v.startsWith("x")) {
      const n = v.startsWith("x") ? parseInt(v.slice(1), 16) : parseInt(v, 8);
      check(n > 0 && n < 128, "encoding");
      return String.fromCharCode(n);
    }
    check(false, "unknown_escape");
  });
}

export function project(text, db, fields, accept = null) {
  check(
    sourceNames.includes(db) && typeof text === "string" && text.length < 16 * 1024 * 1024,
    "snapshot_size",
  );
  const columns = Object.entries(fields).map(([name, s]) => [name, s.split(" ")]);
  const wanted = new Map(columns);
  const result = Object.fromEntries(columns.map(([name]) => [name, []]));
  const seen = new Set();
  let inDB = false,
    count = 0,
    group,
    cols,
    indices,
    starts = 0,
    ends = 0,
    cursor = 0,
    rows = 0;
  while (cursor < text.length) {
    const n = text.indexOf("\n", cursor);
    const line = text.slice(cursor, n < 0 ? text.length : n).replace(/\r$/, "");
    cursor = n < 0 ? text.length : n + 1;
    if (group) {
      if (line === "\\.") {
        group = null;
        continue;
      }
      if (group === "*") continue;
      const parts = line.split("\t");
      check(++rows <= 200_000 && parts.length === cols.length, "row_shape");
      const get = (key) => {
        check(indices.has(key), "unknown_column");
        return field(parts[indices.get(key)]);
      };
      if (accept && !accept(group, get)) continue;
      const row = {};
      for (const key of wanted.get(group)) row[key] = get(key);
      result[group].push(row);
    } else if (line === "-- PostgreSQL database cluster dump") {
      check(!starts && !ends, "snapshot_header");
      starts++;
    } else if (line === "-- PostgreSQL database cluster dump complete") {
      check(starts === 1 && !ends, "snapshot_footer");
      ends++;
    } else if (line.startsWith("\\connect ")) {
      check(starts && !ends, "connection_order");
      inDB = line.split(/\s+/)[1].replaceAll('"', "") === db;
      if (inDB) count++;
    } else if (line.startsWith("COPY ")) {
      check(starts && !ends, "copy_order");
      group = "*";
      if (!inDB) continue;
      const m = /^COPY (?:public\.)?("[a-zA-Z0-9_]+"|[a-zA-Z0-9_]+) \((.+)\) FROM stdin;$/.exec(line);
      check(m, "copy_syntax");
      const name = m[1].replaceAll('"', "").toLowerCase();
      if (!wanted.has(name)) continue;
      check(!seen.has(name), "duplicate_table");
      seen.add(name);
      group = name;
      cols = m[2].split(",").map((s) => s.trim().replaceAll('"', "").toLowerCase());
      indices = new Map(cols.map((v, i) => [v, i]));
      check(
        indices.size === cols.length && cols.length <= 512 && wanted.get(name).every((k) => indices.has(k)),
        "schema_change",
      );
    } else if (inDB && /^INSERT INTO /i.test(line)) {
      check(false, "unsupported_format");
    } else if (ends) {
      check(!line.trim() || line.startsWith("--") || line.startsWith("\\unrestrict "), "trailing_snapshot");
    }
  }
  check(
    starts === 1 && ends === 1 && count === 1 && !group && seen.size === wanted.size,
    "incomplete_snapshot",
  );
  return result;
}

export async function snapshot(store, name, now) {
  check(sourceNames.includes(name), "unknown_source");
  const key = name + "-backup/latest.sql.gz";
  const meta = await store.head(key);
  check(meta && meta.size > 32 && meta.size <= 10 * 1024 * 1024, "no_snapshot");
  const date = new Date(meta.uploaded).getTime();
  check(Number.isFinite(date) && date <= now + 300_000 && date > now - 6 * 3600_000, "stale_snapshot");
  const obj = await store.get(key, { onlyIf: { etagMatches: meta.etag } });
  check(obj?.body && obj.etag === meta.etag && obj.size === meta.size, "changed_snapshot");
  const raw = await bounded(obj.body.pipeThrough(new DecompressionStream("gzip")), 16 * 1024 * 1024);
  const text = decode(raw);
  check(utf8.encode(text.slice(0, 2)).length === 2 && text.startsWith("--"), "snapshot_encoding");
  return { text, date, etag: meta.etag };
}
