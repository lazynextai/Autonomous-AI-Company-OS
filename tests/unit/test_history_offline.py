"""Exercise the Mac verifier with fake schedules and in-memory recovery samples only."""
import datetime as dt
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import sqlite3
import tarfile

import pytest


MAC = Path(__file__).resolve().parents[2] / "ops" / "history-drive" / "mac"
FIRST = 1797611400  # 18 December 2026 at 22:00 in India


def load(name):
    spec = importlib.util.spec_from_file_location(name, MAC / (name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


runner = load("coordinator")
archive = load("check_archive")


def fixture(index):
    return {"batch": f"run-{8000 + index}-1", "at": (FIRST + index * 3600 + 32) * 1000,
            "complete": True, "bytes": 8120, "sha256": hashlib.sha256(str(index).encode()).hexdigest()}


def listing(rows):
    def read(target):
        return {"entries": [r for r in rows if dt.datetime.fromtimestamp(
            r["at"] / 1000, dt.timezone.utc).date().isoformat() == target]}
    return read


def success(row):
    return {"captured": row["at"] - 1000, "oldest_seconds": 180,
            "counts": {"post": 1, "message": 1, "drafts": 1, "campaign": 2, "media": 2}}


@pytest.fixture
def db():
    conn = sqlite3.connect(":memory:")
    runner.init_db(conn)
    try:
        yield conn
    finally:
        conn.close()


def test_first_slot_and_early_start(db):
    checks = []
    message, attention = runner.check_all(db, FIRST, FIRST - 5, "health", listing([fixture(-1)]), checks.append)
    assert "Ready" in message and not attention and not checks
    message, attention = runner.check_all(db, FIRST, FIRST + 50, "health", listing([]), checks.append)
    assert "Waiting" in message and not attention
    message, attention = runner.check_all(db, FIRST, FIRST + 1400, "health", listing([]), checks.append)
    assert "awaiting" in message and attention


def test_week_is_exactly_once_with_repeated_ticks_and_utc_rollover(db):
    visits = []
    current = []
    for n in range(168):
        current.append(fixture(n))
        for minute in (2, 17, 32, 47):
            now = FIRST + n * 3600 + minute * 60
            result, issue = runner.check_all(db, FIRST, now, "health", listing(current[-52:]),
                                             lambda row: visits.append(row["batch"]) or success(row))
            assert not issue
    assert "168 of 168" in result
    assert visits == [r["batch"] for r in current]
    assert db.execute("SELECT sum(attempts) FROM copies").fetchone()[0] == 168


def test_sleep_for_a_week_catches_up_in_batches_without_gaps(db):
    now = FIRST + 167 * 3600 + 600
    read = listing([fixture(i) for i in range(168)])
    for n in range(17):
        report, issue = runner.check_all(db, FIRST, now + n, "health", read, success)
        if n == 0:
            assert issue and "12 encrypted" in report
            assert db.execute("SELECT state FROM copies WHERE batch='run-8167-1'").fetchone()[0] == "verified"
    assert not issue and "168 of 168" in report


def test_network_failure_and_damaged_copy_are_retried_independently(db):
    now = FIRST + 3900
    read = listing([fixture(0), fixture(1)])

    def fail(_):
        raise runner.Failure("recovery")

    assert runner.check_all(db, FIRST, now, "health", fail, success)[1]
    msg, issue = runner.check_all(db, FIRST, now, "health", read,
                                  lambda r: fail(r) if r["batch"] == "run-8000-1" else success(r))
    assert issue and "recovery check failed" in msg and "1 of 2" in msg
    assert not runner.check_all(db, FIRST, now + 140, "health", read, success)[1]
    assert [s[0] for s in db.execute("SELECT attempts FROM copies ORDER BY at")] == [2, 1]


def test_disappeared_or_changed_file_does_not_overwrite_the_good_receipt(db):
    now = FIRST + 250
    row = fixture(0)
    assert not runner.check_all(db, FIRST, now, "health", listing([row]), success)[1]
    assert runner.check_all(db, FIRST, now, "health", listing([]), success)[1]
    assert not runner.check_all(db, FIRST, now, "health", listing([row]), success)[1]
    changed = dict(row, sha256="0" * 64)
    report, issue = runner.check_all(db, FIRST, now + 1, "health", listing([changed]), success)
    assert issue and "file changed" in report
    assert db.execute("SELECT sha256 FROM copies").fetchone()[0] == row["sha256"]


def test_incomplete_is_not_opened_and_stale_sources_are_flagged(db):
    now = FIRST + 4500
    rows = [dict(fixture(0), complete=False), fixture(1)]
    opened = []
    report, issue = runner.check_all(db, FIRST, now, "health", listing(rows),
                                     lambda r: opened.append(r["batch"]) or dict(success(r), oldest_seconds=3700))
    assert issue and "incomplete" in report and "behind" in report and opened == ["run-8001-1"]


@pytest.mark.parametrize("change", [
    {"batch": "../example"}, {"bytes": -1}, {"bytes": True}, {"complete": 1},
    {"at": 0}, {"sha256": "0" * 63}, {"name": "not requested"},
])
def test_reject_malformed_index(change):
    with pytest.raises(runner.Failure):
        runner.catalog({"entries": [dict(fixture(0), **change)]}, runner.date_start(FIRST))


def sample(bad=None):
    stamp = dt.datetime.fromtimestamp(FIRST, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    name = "Attachments/000001.png"
    img = b"\x89PNG\r\n\x1a\n" + b"x" * 5000
    row = {"id": "site/1", "kind": "post", "status": "draft", "date": stamp, "channel": "",
           "title": "Title", "text": "Example", "attachments": [name]}
    doc = {"format": "Lazynext private history", "version": 1, "createdAt": stamp, "limitations": [],
           "entries": [row], "files": [{"name": name, "bytes": len(img)}],
           "sources": {k: stamp for k in ["postiz", "listmonk", "mattermost"]}}
    text = f"Lazynext company history\n{stamp}\nDrafts are inactive.\nPost   ·   draft   ·   {stamp}\nTitle\n\nExample\n{name}\n"
    if bad == "changed text":
        row["text"] = "Missing"
    if bad == "stale":
        doc["sources"]["postiz"] = "2025-01-01T00:00:00.000Z"
    if bad == "duplicate":
        doc["entries"].append(row)
    if bad == "limited":
        doc["limitations"].append("missing")
    if bad == "wrong size":
        doc["files"][0]["bytes"] -= 1
    if bad == "wrong type":
        img = b"x" * len(img)
    if bad == "path":
        name = "../missing"
    data = bytearray()
    for path, raw in [("History.txt", text.encode()), ("Records.json", json.dumps(doc).encode()), (name, img)]:
        info = tarfile.TarInfo(path)
        info.size = len(raw)
        info.mode = 0o600
        if bad == "link" and path == name:
            info.type = tarfile.SYMTYPE
        data += info.tobuf(tarfile.USTAR_FORMAT) + raw + bytes(-len(raw) % 512)
    data += bytes(1024)
    if bad == "truncated":
        data.pop()
    return io.BytesIO(data)


def test_restore_checks_docs_attachments_and_counts_without_extracting():
    result = archive.verify(sample(), FIRST * 1000)
    assert result["counts"] == dict(message=0, media=1, post=1, campaign=0, drafts=1)
    assert "Example" not in json.dumps(result)


@pytest.mark.parametrize("bad", [
    "limited", "changed text", "stale", "duplicate", "wrong size", "wrong type", "path", "link", "truncated",
])
def test_malformed_or_unrecoverable_data_never_passes(bad):
    with pytest.raises(ValueError):
        archive.verify(sample(bad), FIRST * 1000)
