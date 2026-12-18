"""Offline child. Read the authenticated archive as a stream. Never extract or log records."""
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import resource
import stat
import subprocess
import sys
import tarfile


def require(ok):
    if not ok:
        raise ValueError("verification")


def locked(path, mode):
    st = path.lstat()
    require(stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and st.st_uid == os.getuid())
    require(stat.S_IMODE(st.st_mode) == mode)


def timestamp(value):
    require(isinstance(value, str) and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z", value))
    return round(dt.datetime.fromisoformat(value).timestamp() * 1000)


def read_exact(stream, count):
    data = stream.read(count)
    require(len(data) == count)
    return data


def entry(stream):
    info = tarfile.TarInfo.frombuf(read_exact(stream, 512), "utf-8", "strict")
    require(info.type == tarfile.REGTYPE and not info.linkname and info.uid == info.gid == 0)
    require(info.mode == 0o600 and 0 < info.size <= 2**31)
    return info.name, info.size


def padding(stream, size):
    n = (-size) % 512
    require(read_exact(stream, n) == bytes(n))


def document(stream, expected):
    name, size = entry(stream)
    require(name == expected and size <= 96 * 1024**2)
    value = read_exact(stream, size).decode("utf-8")
    padding(stream, size)
    return value


def media_type(ext, prefix):
    if ext in ("mp4", "3gp", "avif", "heic", "mov"):
        return prefix[4:8] == b"ftyp" or (ext == "mov" and prefix[4:8] in (b"moov", b"mdat"))
    if ext in ("avi", "webp"):
        return prefix[:4] == b"RIFF" and prefix[8:12] == (b"AVI " if ext == "avi" else b"WEBP")
    signatures = {
        "jpg": (b"\xff\xd8\xff",), "png": (b"\x89PNG\r\n\x1a\n",),
        "gif": (b"GIF87a", b"GIF89a"), "webm": (b"\x1aE\xdf\xa3",), "mkv": (b"\x1aE\xdf\xa3",),
        "bmp": (b"BM",), "tiff": (b"II*\0", b"MM\0*"), "mpeg": (b"\0\0\x01",),
    }
    return prefix.startswith(signatures.get(ext, ()))


def check_media(stream, files):
    require(isinstance(files, list) and len(files) <= 3500)
    expected = {}
    for record in files:
        require(set(record) == {"name", "bytes"} and type(record["bytes"]) is int)
        name = record["name"]
        require(re.fullmatch(r"Attachments/[0-9]{6}\.[a-z0-9]{2,6}", name) and name not in expected)
        expected[name] = record["bytes"]
    seen = set()
    total = 0
    for _ in expected:
        name, size = entry(stream)
        require(name in expected and name not in seen and expected[name] == size)
        seen.add(name)
        total += size
        require(total <= 2**31)
        prefix = read_exact(stream, min(size, 12))
        require(media_type(name.split(".")[-1], prefix))
        remaining = size - len(prefix)
        while remaining:
            remaining -= len(read_exact(stream, min(remaining, 128 * 1024)))
        padding(stream, size)
    require(read_exact(stream, 1024) == bytes(1024) and not stream.read(1))
    return seen


def verify(stream, drive_time):
    text = document(stream, "History.txt")
    doc = json.loads(document(stream, "Records.json"))
    require(set(doc) == {"format", "version", "createdAt", "sources", "limitations", "entries", "files"})
    require(doc["format"] == "Lazynext private history" and doc["version"] == 1 and doc["limitations"] == [])
    at = timestamp(doc["createdAt"])
    # Drive sets createdTime at upload. Allow clock skew and a long media transfer.
    require(-300_000 <= drive_time - at <= 1800_000)
    require(text.startswith("Lazynext company history\n" + doc["createdAt"] + "\n"))
    require("Drafts are inactive." in text)
    sources = doc["sources"]
    require(set(sources) == {"postiz", "listmonk", "mattermost"})
    ages = [(at - timestamp(t)) // 1000 for t in sources.values()]
    require(min(ages) >= -300 and max(ages) < 21600)
    files = check_media(stream, doc["files"])
    rows = doc["entries"]
    require(isinstance(rows, list) and len(rows) <= 50_000)
    keys = {"id", "kind", "date", "status", "channel", "text", "title", "attachments"}
    types = {"post": {"draft", "published"}, "campaign": {"draft", "finished"}, "message": {"saved"}}
    labels = {"post": "Post", "campaign": "Email campaign", "message": "Team chat"}
    ids = {item["id"] for item in rows}
    require(len(ids) == len(rows))
    counts = dict(post=0, campaign=0, message=0, drafts=0, media=len(files))
    offset = 0
    for row in rows:
        require(keys <= set(row) <= keys | {"thread"} and row.get("thread", row["id"]) in ids)
        kind = row["kind"]
        require(row["status"] in types[kind] and isinstance(row["attachments"], list))
        require(all(x in files for x in row["attachments"]))
        timestamp(row["date"])
        line = "   ·   ".join(filter(None, (labels[kind], row["channel"], row["status"], row["date"])))
        block = "\n".join((line, row["title"], "", row["text"], *row["attachments"], ""))
        offset = text.index(block, offset) + len(block)
        counts[kind] += 1
        counts["drafts"] += int(row["status"] == "draft")
    return {"captured": at, "counts": counts, "oldest_seconds": max(ages)}


def main():
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    require(sys.flags.isolated and sys.flags.no_site and os.getenv("HOME") == "/var/empty")
    root = Path(__file__).resolve().parents[1]
    recovery = root.parent
    pins = root / "pins.json"
    locked(pins, 0o600)
    config = json.loads(pins.read_bytes())
    age = recovery / "bin/age"
    key = recovery / "company-2026-12.agekey"
    recipient = recovery / "company-2026-12.recipient"
    locked(age, 0o700)
    locked(key, 0o600)
    locked(recipient, 0o600)
    require(hashlib.sha256(age.read_bytes()).hexdigest() == config["age"])
    require(hashlib.sha256(recipient.read_bytes().strip()).hexdigest() == config["recipient"])
    # The parent already points stderr at /dev/null before applying the sandbox.
    with subprocess.Popen([age, "-d", "-i", key], stdin=sys.stdin.buffer, stdout=subprocess.PIPE,
                          close_fds=True) as proc:
        try:
            result = verify(proc.stdout, int(sys.argv[1]))
            # age can emit partial plaintext before authentication completes.
            require(proc.wait(timeout=10) == 0)
        finally:
            if proc.poll() is None:
                proc.kill()
    print(json.dumps(result, separators=(",", ":")))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit(1)
