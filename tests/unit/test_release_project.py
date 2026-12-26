"""The public fallback belongs to one version and contains only the fields used in Code."""

import json

import pytest

from verification.publish.engine import Stop
from verification.publish.project import NAME, REPOSITORY, project_copy

SHA = "b" * 40
SAVED = "2026-01-02T00:00:00Z"


def replies():
    return {
        "": {
            "full_name": REPOSITORY,
            "private": False,
            "visibility": "public",
            "description": "A public example",
            "forks_count": 3,
            "stargazers_count": 1,
            "updated_at": SAVED,
            "owner": {"email": "private-field@example.invalid"},
        },
        "/languages": {"TypeScript": 400, "CSS": 300},
        "/commits?sha=" + SHA + "&per_page=10": [
            {
                "sha": SHA,
                "extra": "private-field",
                "commit": {
                    "message": "Public title\nprivate-field",
                    "author": {
                        "email": "private-field",
                        "date": SAVED,
                        "name": "private-field",
                    },
                    "verification": {"signature": "private-field"},
                },
            },
            {
                "sha": "c" * 40,
                "commit": {
                    "message": "Another title with private-field@example.invalid",
                    "author": {"date": SAVED},
                },
            },
        ],
    }


def test_public_display_only(tmp_path):
    (tmp_path / "README.md").write_text("Owner guide\n" + "s" * 4000 + "private-field")
    data = replies()
    calls = []

    def public(path):
        calls.append(path)
        return data[path]

    packed = project_copy(SHA, tmp_path, public)
    assert "private-field" not in packed
    copy = json.loads(packed)
    assert calls == list(data)
    assert copy["repo"]["language"] == "TypeScript"
    assert copy["repo"]["name"] == NAME
    assert copy["revision"] == SHA and len(copy["readme"]) == 4000
    assert copy["commits"][0]["commit"] == {
        "message": "Public title",
        "author": {"date": SAVED},
    }
    assert copy["commits"][1]["commit"]["message"] == "See this change on GitHub"


def test_wrong_or_private_fails_before_history_lookup(tmp_path):
    for change in (
        {"full_name": "another/owner"},
        {"private": True},
        {"visibility": "internal"},
    ):

        def provider(path):
            assert path == ""
            return {**replies()[""], **change}

        with pytest.raises(Stop, match="public project"):
            project_copy(SHA, tmp_path, provider)


def test_changed_or_incomplete_copy_stops_the_release(tmp_path):
    (tmp_path / "README.md").write_text("Public text")
    for key in ("wrong", "duplicate", "time", "bytes", "empty", "boolean", "readme"):
        data = replies()
        history = list(data.values())[-1]
        if key == "wrong":
            history[0]["sha"] = "d" * 40
        if key == "duplicate":
            history.append(history[-1])
        if key == "time":
            history[0]["commit"]["author"]["date"] = "not a date"
        if key == "bytes":
            data["/languages"]["CSS"] = -1
        if key == "empty":
            data["/languages"] = {}
        if key == "boolean":
            data[""]["forks_count"] = False
        if key == "readme":
            (tmp_path / "README.md").unlink()
        with pytest.raises(Stop, match="public project"):
            project_copy(SHA, tmp_path, data.__getitem__)
