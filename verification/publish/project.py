"""A small, dated fallback for the public project. Never pass a raw provider reply to the build."""

from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
import re

from .engine import REV, Stop, require

REPOSITORY = "lazynextai/Autonomous-AI-Company-OS"
NAME = REPOSITORY.split("/")[1]
URL = "https://github.com/" + REPOSITORY
ERROR = "Could not confirm the public project details for this version."


def date(value):
    require(
        isinstance(value, str)
        and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", value),
        ERROR,
    )
    datetime.fromisoformat(value)
    return value


def count(value):
    require(type(value) is int and 0 <= value < 2**53, ERROR)
    return value


def title(value, limit):
    require(isinstance(value, str), ERROR)
    # Commit bodies, author profiles and contact addresses are outside the display.
    line = " ".join(value.partition("\n")[0].split())
    return "See this change on GitHub" if "@" in line else line[:limit]


def project_copy(revision: str, source: Path, api):
    """Read from the fixed, already approved public repository with the publisher's client."""
    require(REV.fullmatch(revision), ERROR)
    try:
        repo = api("")
        require(
            repo["full_name"] == REPOSITORY
            and repo["private"] is False
            and repo["visibility"] == "public",
            ERROR,
        )
        languages = api("/languages")
        require(
            isinstance(languages, dict)
            and 0 < len(languages) <= 100
            and all(
                re.fullmatch(r"[A-Za-z0-9][+.#/A-Za-z0-9 _-]{0,49}", k)
                for k in languages
            ),
            ERROR,
        )
        languages = {k: count(n) for k, n in languages.items()}
        require(sum(languages.values()) > 0, ERROR)
        rows = api("/commits?sha=" + revision + "&per_page=10")
        require(
            isinstance(rows, list)
            and 1 <= len(rows) <= 10
            and rows[0]["sha"] == revision,
            ERROR,
        )
        commits = []
        seen = set()
        for row in rows:
            sha = row["sha"]
            require(REV.fullmatch(sha) and sha not in seen, ERROR)
            seen.add(sha)
            change = row["commit"]
            commits.append(
                {
                    "sha": sha,
                    "html_url": URL + "/commit/" + sha,
                    "commit": {
                        "author": {"date": date(change["author"]["date"])},
                        "message": title(change["message"], 240) or "View change",
                    },
                }
            )
        path = source / "README.md"
        require(path.is_file() and not path.is_symlink(), ERROR)
        readme = path.read_text(encoding="utf-8")[:4000]
        require(readme.strip(), ERROR)
        data = {
            "revision": revision,
            "saved": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "repo": {
                "name": NAME,
                "html_url": URL,
                "description": title(repo["description"] or "", 400),
                "language": max(languages, key=languages.get),
                "updated_at": date(repo["updated_at"]),
                "stargazers_count": count(repo["stargazers_count"]),
                "forks_count": count(repo["forks_count"]),
            },
            "readme": readme,
            "commits": commits,
            "languages": languages,
        }
        text = json.dumps(data, ensure_ascii=True, separators=(",", ":"))
        require(len(text) <= 48000, ERROR)
        return text
    except (AttributeError, KeyError, IndexError, OSError, TypeError, ValueError):
        raise Stop(ERROR) from None
