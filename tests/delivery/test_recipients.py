"""Pair/2 crosses the private reader, operator and controller without raw addresses."""
import json
import subprocess
from pathlib import Path

import pytest

from verification import receipts
from verification.transport import Client, Result, Stopped

TRACES = ["a" * 32, "b" * 32]
NOW = 1_800_000_000_000
ROOT = Path(__file__).resolve().parents[2]


def reading():
    return {
        "policy": "pair/2",
        "probes": [{"trace": trace, "complete": True,
                    "events": [dict(id=f"record{i}", destination="test-list", release="r1",
                                    created=NOW - 2000, expires=NOW + 60000, mapping="matched")]}
                   for i, trace in enumerate(TRACES)],
    }


def collect(monkeypatch, packet):
    client = Client("https://controller.invalid", "pilot", "test", "x" * 48)
    sent, reads = [], []

    def read(origin, mode, path, **options):
        assert (origin, mode, path) == ("https://reader.invalid", "pilot", "/observations")
        reads.append(json.loads(options["data"]))
        return Result(200, {"content-type": "application/json"}, json.dumps(packet).encode())

    def job(*_):
        return dict(run="run1", revision=4, destination="test-list", now=NOW,
                    release="r1", observeAfter=NOW - 1, probes=[
                        dict(width=w, trace=t, armedAt=NOW - 3000)
                        for w, t in zip([390, 1280], TRACES, strict=True)])

    def write(ticket, version, name, payload):
        assert (ticket, version, name) == ("ticket", 4, "receipts")
        sent.append(payload)
        return {"revision": 5}

    monkeypatch.setattr(receipts, "request", read)
    monkeypatch.setattr(client, "get", job)
    monkeypatch.setattr(client, "post", write)
    summary = receipts.observe(client, "ticket", "https://reader.invalid", "k" * 44, "test-list")
    assert reads == [{"traces": TRACES, "policy": "pair/2"}]
    assert len(sent) == 1 and sent[0]["policy"] == "pair/2"
    assert all(word not in json.dumps([sent, summary]) for word in ("@", "record0", "record1", "created", "expires"))
    assert all(t not in json.dumps(summary) for t in TRACES)
    return sent[0]["probes"], summary


def test_reader_and_controller_use_the_same_evidence(monkeypatch):
    packet = reading()
    before, summary = collect(monkeypatch, packet)
    assert [row["mapping"] for row in summary["receipts"]] == ["matched", "matched"]
    rows = [dict(**probe["events"][0], trace=probe["trace"]) for probe in packet["probes"]]
    expected = subprocess.check_output(
        ["node", "--input-type=module", "-e", """
        import { singleReceipt } from './worker/src/delivery/release-set.ts';
        console.log(JSON.stringify(await Promise.all(JSON.parse(process.argv[1]).map(singleReceipt))));
        """, json.dumps(rows)], cwd=ROOT, text=True)
    assert [item["digest"] for item in before] == json.loads(expected)
    packet["probes"][1]["events"][0]["created"] += 1
    after, _ = collect(monkeypatch, packet)
    assert after[0] == before[0] and after[1]["digest"] != before[1]["digest"]


@pytest.mark.parametrize("change", [
    {"created": True}, {"created": NOW - 3001}, {"created": NOW + 1}, {"expires": NOW},
    {"expires": 2**53}, {"mapping": "yes"}, {"mapping": 1}, {"email": "sample@invalid.test"},
])
def test_unsupported_fields_or_times_do_not_confirm_delivery(monkeypatch, change):
    packet = reading()
    packet["probes"][0]["events"][0].update(change)
    rows, _ = collect(monkeypatch, packet)
    assert rows[0]["available"] is False and rows[0]["digest"] is None
    assert "mapping" not in rows[0] and rows[1]["mapping"] == "matched"


def test_legacy_or_incomplete_pair_cannot_supply_address_evidence(monkeypatch):
    packet = reading()
    packet["policy"] = "pair/1"
    rows, _ = collect(monkeypatch, packet)
    assert not any(row["available"] for row in rows)
    missing = reading()["probes"][0]
    missing["events"][0].pop("mapping")
    with pytest.raises(Stopped):
        receipts.inspect_events(missing, TRACES[0], "test-list", "r1", mode="pilot")


def test_unknown_and_wrong_are_useful_even_when_counts_match(monkeypatch):
    packet = reading()
    for row, state in zip(packet["probes"], ["different", "unverified"], strict=True):
        row["events"][0]["mapping"] = state
    rows, _ = collect(monkeypatch, packet)
    assert [(r["matches"], r["mapping"]) for r in rows] == [(1, "different"), (1, "unverified")]


def test_practice_alias_comes_from_the_selected_test_subscriber():
    from verification.fixtures import fixture

    with fixture(stored=True) as f:
        f.site.receive(TRACES[0], subscriber=TRACES[1] + "@lazynext.invalid")
        f.site.receive(TRACES[1], subscriber=TRACES[1] + "@lazynext.invalid")
        rows = receipts.read_pair(f.inbox, "fixture", f.site.sink_key, TRACES)
        assert rows[0] == {"trace": TRACES[0], "complete": False, "events": []}
        assert rows[1]["complete"] and len(rows[1]["events"]) == 1
        with pytest.raises(Stopped):
            f.site.receive(TRACES[0], subscriber="not-a-test")
