"""Use separate, non-interactive sandboxes to fetch and open encrypted backups."""
import datetime as dt
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import resource
import selectors
import signal
import sqlite3
import stat
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
STATE = ROOT / "state"
HOUR = 3600
DAY = HOUR * 24
BATCH = re.compile(r"run-[1-9]\d{0,21}-[1-9]\d{0,5}")
HEX = re.compile(r"[0-9a-f]{64}")
ENV = {"PATH": "/usr/bin:/bin", "HOME": "/var/empty", "LANG": "C", "LC_ALL": "C"}
INDIA = dt.timezone(dt.timedelta(hours=5, minutes=30))


class Failure(Exception):
    pass


def check(ok, label="check"):
    if not ok:
        raise Failure(label)


def private(path, directory=False):
    info = path.lstat()
    check(info.st_uid == os.getuid() and stat.S_IMODE(info.st_mode) == (0o700 if directory else 0o600))
    check(stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode) and info.st_nlink == 1)


def child(online):
    # Neither child can write files. Only the isolated reader can read the key.
    # Allow the interpreter itself under ~/.local, but no other home files.
    only = [sys.base_prefix, str(ROOT / "code"), str(ROOT / "pins.json")]
    if online:
        only.append(str(ROOT / "client"))
    else:
        only.extend(str(ROOT.parent / x) for x in (
            "bin/age", "company-2026-12.agekey", "company-2026-12.recipient",
        ))
    paths = " ".join("(subpath " + json.dumps(path) + ")" for path in only)
    policy = (
        '(version 1)(allow default)(deny file-write*)(deny file-read* (subpath "/Users"))'
        '(allow file-read* ' + paths + ')'
        '(deny mach-lookup (global-name "com.apple.systemevents"))'
        + ("(deny process-fork)" if online else "(deny network*)")
    )
    return ["/usr/bin/sandbox-exec", "-p", policy, sys.executable, "-I", "-S", "-B"]


def fetch(target):
    args = [*child(True), ROOT / "code/fetch_sealed.py", target]
    p = subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True, timeout=60, env=ENV, cwd="/")
    check(p.returncode == 0, "connection" if p.returncode == 4 else "catalog")
    return json.loads(p.stdout)


def download(row, temp):
    args = [*child(True), ROOT / "code/fetch_sealed.py", row["batch"], str(row["bytes"])]
    info = os.statvfs(ROOT / "work")
    check(info.f_bavail * info.f_frsize > row["bytes"] + 512 * 1024**2, "space")
    digest = hashlib.sha256()
    until = time.monotonic() + 320
    with subprocess.Popen(args, env=ENV, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, cwd="/") as proc:
        try:
            with selectors.DefaultSelector() as poll:
                poll.register(proc.stdout, selectors.EVENT_READ)
                while True:
                    remain = until - time.monotonic()
                    check(remain > 0 and poll.select(remain), "transfer")
                    block = os.read(proc.stdout.fileno(), 128 * 1024)
                    if not block:
                        break
                    check(temp.tell() + len(block) <= row["bytes"], "checksum")
                    digest.update(block)
                    temp.write(block)
            check(proc.wait(timeout=10) == 0, "transfer")
        finally:
            if proc.poll() is None:
                proc.kill()
    check(temp.tell() == row["bytes"] and digest.hexdigest() == row["sha256"], "checksum")
    temp.seek(0)
    head = temp.read(4096).partition(b"\n--- ")
    check(head[1] and head[0].startswith(b"age-encryption.org/v1\n-> mlkem768x25519 "), "seal")
    check(head[0].count(b"\n-> ") == 1, "seal")
    temp.seek(0)


def open_offline(temp, at):
    temp.seek(0)
    args = [*child(False), ROOT / "code/check_archive.py", str(at)]
    with subprocess.Popen(args, env=ENV, stdin=temp, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          cwd="/", start_new_session=True) as proc:
        try:
            output = proc.communicate(timeout=240)[0]
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)
            raise Failure("recovery")
    check(proc.returncode == 0 and len(output) < 500, "recovery")
    result = json.loads(output)
    check(set(result) == {"captured", "counts", "oldest_seconds"})
    check(type(result["captured"]) is int and abs(result["captured"] - at) <= 1800000)
    check(type(result["oldest_seconds"]) is int and -300 <= result["oldest_seconds"] < 21600)
    check(set(result["counts"]) == {"post", "campaign", "message", "media", "drafts"})
    check(all(type(n) is int and 0 <= n <= 50000 for n in result["counts"].values()))
    return result


def catalog(raw, day_start):
    check(isinstance(raw, dict) and set(raw) == {"entries"} and isinstance(raw["entries"], list))
    entries = {}
    for r in raw["entries"]:
        check(set(r) == {"batch", "at", "bytes", "sha256", "complete"})
        check(BATCH.fullmatch(r["batch"]) and r["batch"] not in entries and HEX.fullmatch(r["sha256"]))
        check(type(r["at"]) is int and day_start <= r["at"] / 1000 < day_start + DAY)
        check(type(r["bytes"]) is int and 1024 < r["bytes"] < 3 * 2**30)
        check(type(r["complete"]) is bool)
        entries[r["batch"]] = r
    return entries


def init_db(db):
    db.row_factory = sqlite3.Row
    db.executescript("""
        CREATE TABLE IF NOT EXISTS scans(day INTEGER PRIMARY KEY, last INTEGER, ok INTEGER);
        CREATE TABLE IF NOT EXISTS copies(
            batch TEXT PRIMARY KEY, at INTEGER NOT NULL, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
            state TEXT NOT NULL, attempts INTEGER DEFAULT 0, tried INTEGER DEFAULT 0, verified INTEGER,
            captured INTEGER, oldest INTEGER, counts TEXT, via TEXT
        );
        CREATE INDEX IF NOT EXISTS by_time ON copies(at);
    """)


def date_start(unix):
    return (unix // DAY) * DAY


def days_to_scan(db, first, now):
    # Check today first. Catch up older days in bounded, rotating batches,
    # including the last UTC day before sleep and late Google listings.
    scanned = {s["day"]: s for s in db.execute("SELECT * FROM scans")}
    today = date_start(now)
    pending = []
    for day in range(date_start(first), today, DAY):
        item = scanned.get(day)
        if not item or not item["ok"] or item["last"] < day + DAY + HOUR:
            pending.append((item["last"] if item else 0, day))
    return [today] + [d for _, d in sorted(pending)[:3]]


def sync_day(db, first, now, day, listing):
    entries = catalog(listing, day)
    check(all(at["at"] / 1000 <= now + 300 for at in entries.values()))
    with db:
        for ident, item in entries.items():
            if item["at"] < 1000 * first:
                continue
            original = db.execute("SELECT * FROM copies WHERE batch=?", (ident,)).fetchone()
            facts = (item["at"], item["bytes"], item["sha256"])
            state = "pending" if item["complete"] else "incomplete"
            if not original:
                db.execute("INSERT INTO copies(batch,at,bytes,sha256,state) VALUES(?,?,?,?,?)",
                           (ident, *facts, state))
            elif (original["at"], original["bytes"], original["sha256"]) != facts or not item["complete"]:
                # Never replace a recorded digest with a different file.
                db.execute("UPDATE copies SET state=? WHERE batch=?",
                           ("changed" if item["complete"] else "incomplete", ident))
            elif original["state"] == "missing":
                db.execute("UPDATE copies SET state='pending' WHERE batch=?", (ident,))
        for record in db.execute("SELECT batch FROM copies WHERE at>=? AND at<?",
                                 (day * 1000, (day + DAY) * 1000)).fetchall():
            if record["batch"] not in entries:
                db.execute("UPDATE copies SET state='missing' WHERE batch=? AND state!='changed'",
                           (record["batch"],))
        db.execute("INSERT OR REPLACE INTO scans VALUES(?,?,1)", (day, now))


def verify_item(row):
    # TemporaryFile is unlinked as soon as opened. Only sealed bytes go here.
    with tempfile.TemporaryFile(dir=ROOT / "work") as temp:
        download(row, temp)
        return open_offline(temp, row["at"])


def pending(db, limit=12):
    # Include the newest copy immediately even when the Mac missed many days.
    query = """SELECT * FROM copies
        WHERE state NOT IN ('verified','changed','missing','incomplete') """
    newest = db.execute(query + " ORDER BY at DESC LIMIT 1").fetchone()
    if not newest:
        return []
    more = db.execute(query + " AND batch!=? ORDER BY tried,at LIMIT ?", (newest["batch"], limit - 1))
    return [newest, *more]


def check_items(db, via, deadline, verify=verify_item):
    for row in pending(db):
        if time.monotonic() >= deadline:
            break
        now = int(time.time())
        with db:
            db.execute("UPDATE copies SET tried=?,attempts=attempts+1 WHERE batch=?", (now, row["batch"]))
        try:
            result = verify(row)
            with db:
                db.execute("""UPDATE copies SET state='verified', verified=?, captured=?,
                              oldest=?, counts=?, via=? WHERE batch=?""",
                           (int(time.time()), result["captured"], result["oldest_seconds"],
                            json.dumps(result["counts"], sort_keys=True), via, row["batch"]))
        except Exception as error:
            cause = str(error) if isinstance(error, Failure) else "check"
            if cause not in ("transfer", "checksum", "space", "recovery", "seal"):
                cause = "check"
            with db:
                db.execute("UPDATE copies SET state=? WHERE batch=?", (cause, row["batch"]))


def published(path, content):
    fd, name = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            out.write(content)
            out.flush()
            os.fsync(out.fileno())
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def stamp(seconds):
    return dt.datetime.fromtimestamp(seconds, INDIA).strftime("%d %b %Y, %I:%M %p")


def summary(db, first, now):
    verified = list(db.execute("SELECT * FROM copies WHERE state='verified' ORDER BY at DESC"))
    bad = list(db.execute("SELECT state,at FROM copies WHERE state!='verified' ORDER BY at DESC"))
    failed_days = db.execute("SELECT count(*) FROM scans WHERE ok=0").fetchone()[0]
    slots = set(range(first, now + 1, HOUR))
    def hour(t):
        return first + ((t // 1000 - first) // HOUR) * HOUR
    covered = {hour(x["captured"]) for x in verified}
    gaps = sorted(slots - covered)
    overdue = [s for s in gaps if now - s >= 1200]
    stale = sum(1 for x in verified if x["oldest"] >= 3600)
    issues = bool(overdue or bad or failed_days or stale)
    if issues:
        headline = "Please review the items below."
    elif now < first:
        headline = "Ready for the first hourly backup."
    elif gaps:
        headline = "Waiting for the latest hourly backup."
    else:
        headline = "All hourly backups through " + stamp(max(slots)) + " passed the offline check."
    lines = [
        "Lazynext  |  Hourly backup checks",
        "",
        headline,
        "Last check on this Mac at " + stamp(now) + " India time.",
        "Automatic offline checks started with the backup due " + stamp(first) + ".",
        "",
        f"{len(verified)} encrypted files opened successfully.",
        f"{len(covered & slots)} of {len(slots)} scheduled hours verified.",
    ]
    if gaps:
        lines.append(f"{len(gaps)} hours awaiting verification. Earliest due " + stamp(gaps[0]) + ".")
    if failed_days:
        lines.append("The full list of Drive files could not be checked. The Mac will retry.")
    if stale:
        lines.append(f"{stale} files opened but a source was at least one hour behind.")
    if bad:
        reasons = {"space": "Free space is low on this Mac.", "missing": "A file was missing in Drive.",
                   "incomplete": "A file was marked incomplete.", "checksum": "The file did not match Drive.",
                   "changed": "A previously recorded file changed.", "recovery": "A recovery check failed.",
                   "pending": "Catching up on saved files.", "transfer": "A download was interrupted."}
        lines.append(f"{len(bad)} files still need checking.")
        for line in sorted({reasons.get(x["state"], "A file could not be verified.") for x in bad}):
            lines.append(line)
    if verified:
        lines.extend(["", "Most recent successful checks"])
        for item in verified[:24]:
            counts = json.loads(item["counts"])
            lines.append(stamp(item["captured"] / 1000) + "  |  " +
                         f'{counts["post"]} posts, {counts["campaign"]} campaigns, ' +
                         f'{counts["message"]} messages, {counts["media"]} media files. ' +
                         f'{counts["drafts"]} drafts included.')
    lines += ["", "These checks run while you are signed in on this Mac. The screen can be locked.",
              "After sleep or lost internet access the Mac checks missed files in the background.",
              "If this report stays out of date for over an hour while you are signed in and online,",
              "or a warning persists, keep earlier good copies and have the backup connection checked.",
              "The check opens a copy in memory. It never posts, sends or changes live records.", ""]
    return "\n".join(lines), issues


def check_all(db, first, now, via, read=fetch, verify=verify_item):
    deadline = time.monotonic() + 450
    for day in days_to_scan(db, first, now):
        try:
            target = dt.datetime.fromtimestamp(day, dt.timezone.utc).date().isoformat()
            sync_day(db, first, now, day, read(target))
        except Exception:
            with db:
                db.execute("INSERT OR REPLACE INTO scans VALUES(?,?,0)", (day, now))
    check_items(db, via, deadline, verify)
    return summary(db, first, now)


def main():
    os.umask(0o077)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    check(sys.flags.isolated and sys.flags.no_site)
    owner = ROOT.parent / "hourly-history"
    for folder in (ROOT, ROOT.parent, ROOT / "work", ROOT / "client", ROOT / "code", STATE, owner):
        private(folder, True)
    for path in (ROOT / "pins.json", ROOT / "client/device", ROOT / "code/check_archive.py",
                 ROOT / "code/fetch_sealed.py", ROOT / "code/coordinator.py"):
        private(path)
    first = json.loads((ROOT / "pins.json").read_bytes())["first_slot"]
    check(type(first) is int and first % HOUR == 1800)
    with (STATE / "lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return 0
        report = owner / "Automatic verification.txt"
        now = int(time.time())
        via = "health" if sys.argv[1:] == ["--health"] else "manual"
        try:
            storage = STATE / "checks.sqlite3"
            if storage.exists() or storage.is_symlink():
                private(storage)
            db = sqlite3.connect(storage)
            try:
                init_db(db)
                message, attention = check_all(db, first, now, via)
            finally:
                db.close()
            published(report, message)
            return int(attention)
        except Exception:
            published(report, "The hourly check needs attention. Last attempt " + stamp(now) +
                      " India time.\nKeep earlier copies safe. The Mac will retry.\n")
            return 1


if __name__ == "__main__":
    sys.exit(main())
