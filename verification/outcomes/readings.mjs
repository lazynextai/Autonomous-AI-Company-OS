// Only local files named by the person running the tool. Never follow
// a final symlink, open an output as input, or re-use a previous result.
import {
  constants as flags,
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { parseFile, sizeLimit } from "./input.mjs";
import { allowed } from "./pack.mjs";

const ensure = (valid) => {
  if (!valid) throw Error("Check the local source.");
};
function sameLocation(path) {
  // macOS aliases such as /tmp resolve to /private/tmp. Pin their resolved
  // parent for subsequent reads and reject symlinks at the selected entry.
  const pathName = resolve(path);
  const stat = lstatSync(pathName);
  ensure(!stat.isSymbolicLink());
  const absolute = realpathSync(pathName);
  return { absolute, stat };
}
export function read(path, budget = { left: sizeLimit }) {
  const { absolute, stat } = sameLocation(path);
  ensure(stat.isFile() && stat.size <= budget.left && stat.size > 0);
  const fd = openSync(absolute, flags.O_RDONLY | flags.O_NOFOLLOW | flags.O_NONBLOCK);
  try {
    const current = fstatSync(fd);
    ensure(
      current.isFile() &&
        current.dev === stat.dev &&
        current.ino === stat.ino &&
        current.size === stat.size,
    );
    const bytes = Buffer.alloc(current.size);
    let received = 0;
    while (received < bytes.length) {
      const n = readSync(fd, bytes, received, bytes.length - received, null);
      ensure(n > 0);
      received += n;
    }
    const end = fstatSync(fd);
    ensure(
      end.size === current.size && current.mtimeMs === end.mtimeMs && current.ctimeMs === end.ctimeMs,
    );
    budget.left -= received;
    return parseFile(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } finally {
    closeSync(fd);
  }
}

// The external observer appends one complete reading object per numbered
// file. Missing sequence numbers or unrelated files make the batch unsafe.
export function source(path) {
  const { absolute, stat } = sameLocation(path);
  if (stat.isFile()) return () => read(absolute);
  ensure(stat.isDirectory());
  return (plan, clock) => {
    allowed(plan, clock());
    const verify = () => {
      const d = lstatSync(absolute);
      ensure(d.isDirectory() && d.dev === stat.dev && d.ino === stat.ino);
      const names = readdirSync(absolute).sort();
      ensure(
        names.length <= 5000 && names.every((n, i) => n === String(i + 1).padStart(6, "0") + ".json"),
      );
      return names;
    };
    const before = verify(),
      budget = { left: sizeLimit };
    const from = Math.max(...plan.plans.map((p) => p.from)),
      until = Math.min(...plan.plans.map((p) => p.until));
    const readings = before.map((name) => {
      const now = clock();
      ensure(from <= now && now < until);
      return read(join(absolute, name), budget);
    });
    ensure(before.length === verify().length);
    allowed(plan, clock());
    return { format: "ln-observations/1", scope: plan.scope, readings };
  };
}
