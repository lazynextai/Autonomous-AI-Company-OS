"""No network or private data. Verify that the examiner requests indexes only."""

from datetime import datetime, timedelta, timezone

import httpx
import pytest

from scripts.check_backup_history import Unverified, history, inspect, listing

NOW = datetime(2026, 1, 15, 12, tzinfo=timezone.utc)
SETTINGS = {
    "CLOUDFLARE_ACCOUNT_ID": "c" * 32,
    "CLOUDFLARE_R2_AUDIT_TOKEN": "mock-only",
    "R2_BUCKET": "private-archives",
}
PREFIX = "sealed-v1/postiz/"


def point(letter, age, size=1000, rolling=False):
    return letter * (26 if rolling else 52), (NOW - age).isoformat(), size


def good():
    return [point("a", timedelta(minutes=35)), point("c", timedelta(minutes=5)),
            point("b", timedelta(minutes=4), rolling=True)]


def test_compares_neighbors_by_time_and_includes_the_window_edge():
    assert history(good()[::-1], NOW) == (2, [])
    rows = [point("e", timedelta(days=14, hours=5)),
            point("d", timedelta(days=13, hours=23), 850), *good()]
    count, alerts = history(rows[::-1], NOW)
    assert count == 3
    assert len(alerts) == 2
    assert "2 gap" in alerts[0] and "15.0%" in alerts[1]
    assert all("2026-01-" in message for message in alerts)


def test_smaller_file_followed_by_a_larger_one_still_requires_review():
    rows = good()
    rows.append(point("e", timedelta(minutes=22), 601))
    assert "39.9%" in history(rows, NOW)[1][0]
    rows[-1] = point("e", timedelta(minutes=22), 851)
    assert history(rows, NOW)[1] == []


def test_legacy_names_handled_only_in_legacy_mode():
    rows = [
        ("pg-20260115T110000.sql.gz", "2026-01-15T11:00:00Z", 500),
        ("pg-20260115T111500.sql.gz", "2026-01-15T11:15:00Z", 500),
        ("latest.sql.gz", "2026-01-15T11:14:55Z", 500),
    ]
    assert history(rows, NOW, True) == (2, [])
    assert "attachment" in history(rows, NOW, True, True)[1][0]
    current = ("files-latest.tgz", "2026-01-15T11:16:03Z", 420)
    old = ("files-latest.tgz", "2026-01-15T10:28:03Z", 420)
    assert history([*rows, current], NOW, True, True) == (2, [])
    assert "attachment" in history([*rows, old], NOW, True, True)[1][0]
    with pytest.raises(Unverified):
        history([*rows, current], NOW, True)
    with pytest.raises(Unverified):
        history(rows, NOW)
    with pytest.raises(Unverified):
        history(good(), NOW, True)


@pytest.mark.parametrize("rows", [
    [], good()[:-1], good()[1:], good()[:2] + [point("f", timedelta(minutes=4), 995, True)],
    good()[:2] + [point("f", timedelta(minutes=13), rolling=True)],
    [point("a", timedelta(hours=8)), point("b", timedelta(hours=6)), point("c", timedelta(hours=6), rolling=True)],
])
def test_no_missing_stale_or_different_baseline_can_pass(rows):
    assert history(rows, NOW)[1]


@pytest.mark.parametrize("extra", [
    ("invalid name", NOW.isoformat(), 123),
    ("x" * 52, NOW.isoformat(), 120),
    ("e" * 52, "no date", 120),
    ("e" * 52, "2026-01-15T12:00:01", 120),
    ("e" * 52, NOW.isoformat(), True),
    ("e" * 52, NOW.isoformat(), 0),
    point("d", timedelta(minutes=-6)),
    point("c", timedelta(minutes=9)),
    point("e", timedelta(minutes=9), rolling=True),
])
def test_reject_ambiguous_sizes_names_times_or_duplicate_pages(extra):
    with pytest.raises(Unverified):
        history([*good(), extra], NOW)


def test_full_inspection_with_pagination_never_gets_content_or_displays_metadata(capsys):
    calls = []

    def respond(req):
        assert req.method == "GET" and req.url.host == "api.cloudflare.com"
        assert req.headers["authorization"] == "Bearer mock-only"
        calls.append(req.url.path)
        if req.url.path.endswith("/domains/managed"):
            data = {"enabled": False}
        elif req.url.path.endswith("/domains/custom"):
            data = {"domains": []}
        else:
            assert req.url.path.endswith("/private-archives/objects")
            prefix = req.url.params["prefix"]
            assert prefix in {f"sealed-v1/{s}/" for s in ("postiz", "listmonk", "mattermost")}
            first = "cursor" not in req.url.params
            if not first:
                assert req.url.params["cursor"] == "continue"
            data = [{"key": prefix + name, "last_modified": datetime.now(timezone.utc).isoformat(),
                     "size": size, "custom_metadata": {"secret": "never-print-this"}}
                    for name, _, size in (good()[:1] if first else good()[1:])]
            meta = {"is_truncated": True, "cursor": "continue"} if first else {"is_truncated": False}
            return httpx.Response(200, json={"success": True, "result": data, "result_info": meta})
        return httpx.Response(200, json={"success": True, "result": data})

    with httpx.Client(transport=httpx.MockTransport(respond)) as client:
        assert inspect(client, SETTINGS, "media")
    assert len(calls) == 10
    text = capsys.readouterr().out
    assert text.count("2 dated copies") == 3
    assert not any(needle in text for needle in ("never-print", PREFIX, "mock-only", "private-archives", "c" * 52))


@pytest.mark.parametrize("info", [{"is_truncated": True}, {"cursor": "repeat", "is_truncated": True},
                                 {"cursor": "leak"}, {"is_truncated": "false"}, []])
def test_refuse_missing_conflicting_or_repeated_cursor(info):
    def respond(req):
        return httpx.Response(200, json={"success": True, "result": [], "result_info": info})
    with httpx.Client(transport=httpx.MockTransport(respond)) as client, pytest.raises(Unverified):
        list(listing(client, SETTINGS, "private-archives", PREFIX))


@pytest.mark.parametrize("status", [302, 403, 429, 500])
def test_access_failure_and_redirect_cannot_turn_into_a_pass(status):
    def respond(req):
        assert req.url.host == "api.cloudflare.com"
        return httpx.Response(status, headers={"location": "https://unexpected.invalid"})
    with httpx.Client(transport=httpx.MockTransport(respond), follow_redirects=True) as client, pytest.raises(Unverified):
        list(listing(client, SETTINGS, "private-archives", PREFIX))


def test_require_private_and_separate_storage_before_inspecting():
    def public(req):
        assert "/objects" not in req.url.path
        return httpx.Response(200, json={"success": True, "result": {"enabled": True, "domains": []}})
    with httpx.Client(transport=httpx.MockTransport(public)) as client:
        for bucket in ("", "media", "private-archives", "../other"):
            with pytest.raises(Unverified):
                inspect(client, {**SETTINGS, "R2_BUCKET": bucket}, "media")
