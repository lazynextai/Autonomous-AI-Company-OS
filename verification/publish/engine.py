"""One decision covers one exact revision and an explicit list of existing sites.

The local journal is also the recovery plan. Before each traffic change we
record the intended pair of versions. A lost HTTP response is ambiguous, so
recovery always reads the serving version and never replays an upload.
"""

from __future__ import annotations

import fcntl
import json
import os
import re
import stat
import tempfile
import time
from collections.abc import Callable
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Protocol

SITES = ("workspace", "dashboard", "public")
REV = re.compile(r"[0-9a-f]{40}")
VERSION = re.compile(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")
PENDING = {"checking", "uploading", "publishing", "verifying", "restoring", "needs-review"}


class Stop(RuntimeError):
    """Safe, fixed explanations. Never include provider responses or credentials."""


def require(condition, message):
    if not condition:
        raise Stop(message)


def utc():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def private_dir(path: Path):
    path.mkdir(parents=True, mode=0o700, exist_ok=True)
    info = path.lstat()
    require(
        stat.S_ISDIR(info.st_mode)
        and path.resolve() == path
        and info.st_uid == os.getuid()
        and not (info.st_mode & 0o077),
        "Choose a private folder owned by this account.",
    )


@contextmanager
def locked(folder: Path):
    private_dir(folder)
    with os.fdopen(os.open(folder / ".lock", os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600), "wb") as f:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Stop("Another release is working. Leave it open.") from None
        yield


def write(path: Path, data: dict):
    fd, tmp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "w") as f:
            json.dump(data, f, indent=2, sort_keys=True)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
        directory = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        Path(tmp).unlink(missing_ok=True)


def read(path: Path):
    info = path.lstat()
    require(
        stat.S_ISREG(info.st_mode)
        and info.st_uid == os.getuid()
        and not (info.st_mode & 0o077)
        and info.st_size <= 128_000,
        "The private release record needs review.",
    )
    data = json.loads(path.read_text())
    require(
        data["format"] == "ln-release/1"
        and REV.fullmatch(data["revision"])
        and isinstance(data["sites"], list)
        and data["sites"]
        and data["sites"] == [s for s in SITES if s in data["sites"]]
        and len(set(data["attempted"])) == len(data["attempted"])
        and data["attempted"] == data["sites"][: len(data["attempted"])],
        "Unexpected release record.",
    )
    for s in data["attempted"]:
        item = data["versions"][s]
        # Older releases had no project overview. A new receipt stores only
        # its fingerprint, never a copy or a path to send the owner cookie to.
        if "project_hash" in item:
            require(
                s == "dashboard"
                and isinstance(item["project_hash"], str)
                and re.fullmatch(r"[0-9a-f]{64}", item["project_hash"]),
                "Invalid public project fingerprint.",
            )
        require(
            VERSION.fullmatch(item["before"])
            and VERSION.fullmatch(item["next"])
            and item["before"] != item["next"]
            and re.fullmatch(r"[0-9a-f]{64}", item["settings"]),
            "Unexpected version in the recovery plan.",
        )
    return data


class Target(Protocol):
    assets: dict[str, dict[str, str]]

    def recheck(self, site: str, revision: str, stored: dict, *, project_hash: str | None = None) -> int: ...
    def snapshot(self, site: str) -> tuple[str, str]: ...
    def prepare(self, sites: list[str]) -> str | None: ...
    def approve_source(self, revision: str) -> None: ...
    def upload(self, site: str) -> str: ...
    def validate(self, site: str, version: str, signature: str) -> None: ...
    def promote(self, site: str, version: str) -> None: ...
    def check(self, site: str, revision: str | None) -> int: ...


class Publish:
    def __init__(self, host: Target, root: Path, notify: Callable[[str], None] = print, sleep=time.sleep):
        self.host, self.root, self.notify, self.sleep = host, root, notify, sleep

    def _record(self, status, site=None):
        self.data["status"] = status
        self.data["events"].append({"at": utc(), "step": status, "site": site})
        write(self.path, self.data)
        self.notify(" · ".join(s for s in [status, site] if s))

    def _expect(self, site, field, retry=False):
        pair = self.data["versions"][site]
        for delay in [0, 1, 2, 4, 8] if retry else [0]:
            if delay:
                self.sleep(delay)
            active, sig = self.host.snapshot(site)
            if (active, sig) == (pair[field], pair["settings"]):
                return
            require(
                active in {pair.get("before"), pair.get("next")},
                "Another version is serving traffic. Manual review required.",
            )
        raise Stop("The expected settings or serving version could not be confirmed.")

    def _recover(self):
        self._record("restoring")
        issues = []
        for site in reversed(self.data["attempted"]):
            pair = self.data["versions"][site]
            try:
                current, signature = self.host.snapshot(site)
                require(signature == pair["settings"], "The site settings changed.")
                if current != pair["before"]:
                    require(current == pair["next"], "A different release is active.")
                    self.host.validate(site, pair["before"], signature)
                    self._expect(site, "next")
                    self.host.promote(site, pair["before"])
                self._expect(site, "before", True)
                self.host.check(site, None)
                self._expect(site, "before")
                self._record("restoring", site)
            except Exception:
                issues.append(site)
        self.data["unconfirmed"] = issues
        self._record("needs-review" if issues else "restored")
        require(
            not issues,
            "Restoration could not be confirmed for " + ", ".join(issues) + ". Check before publishing.",
        )

    def verify(self, path: Path, revision: str):
        with locked(self.root):
            require(
                path.parent == self.root and path.name.endswith(".json"), "Choose a local release record."
            )
            self.data = read(path)
            require(
                self.data["status"] == "verified"
                and self.data["revision"] == revision
                and self.data["approved"] is True
                and self.data["attempted"] == self.data["sites"],
                "Choose a verified release.",
            )
            for site in self.data["sites"]:
                self._expect(site, "next")
                item = self.data["versions"][site]
                self.host.validate(site, item["next"], item["settings"])
                count = self.host.recheck(
                    site, revision, self.data["assets"][site], project_hash=item.get("project_hash")
                )
                require(
                    type(count) is int and count > 0 and count == self.data["files"][site],
                    "Check the saved file counts.",
                )
                self.notify(f"{site} · {count} files checked")
            for site in self.data["sites"]:
                self._expect(site, "next")

    def restore(self, path: Path, revision: str):
        with locked(self.root):
            require(
                path.parent == self.root and path.name.endswith(".json"), "Choose a saved release here."
            )
            self.data = read(path)
            self.path = path
            require(
                self.data["revision"] == revision and self.data["status"] in PENDING | {"verified"},
                "Choose the exact original revision.",
            )
            # Never walk back through a newer release based on a stale receipt.
            for site in self.data["attempted"]:
                pair = self.data["versions"][site]
                current, sig = self.host.snapshot(site)
                require(
                    sig == pair["settings"] and current in {pair["before"], pair["next"]},
                    "Newer software or settings are in use. Nothing was restored.",
                )
            self._recover()

    def run(self, revision: str, sites: list[str], *, approved: str | None) -> Path:
        require(
            bool(REV.fullmatch(revision)) and sites and sites == [s for s in SITES if s in sites],
            "Choose a complete revision and an explicit set of supported sites.",
        )
        require(approved is None or approved == revision, "Approval was for a different revision.")
        with locked(self.root):
            for prior in self.root.glob("*.json"):
                require(
                    read(prior)["status"] not in PENDING,
                    "Review the interrupted release before starting another.",
                )
            self.path = self.root / (str(time.time_ns()) + "-" + revision[:12] + ".json")
            self.data = dict(
                format="ln-release/1",
                revision=revision,
                sites=sites,
                versions={},
                attempted=[],
                files={},
                events=[],
                approved=approved is not None,
            )
            self._record("checking")
            try:
                self.host.approve_source(revision)
                for site in sites:
                    active, settings = self.host.snapshot(site)
                    require(
                        VERSION.fullmatch(active) and re.fullmatch(r"[a-f0-9]{64}", settings),
                        "Unexpected serving version or settings.",
                    )
                    self.data["versions"][site] = dict(before=active, settings=settings)
                    self.host.validate(site, active, settings)
                    self.host.check(site, None)
                project_hash = self.host.prepare(sites)
                if "dashboard" in sites:
                    require(
                        isinstance(project_hash, str) and re.fullmatch(r"[0-9a-f]{64}", project_hash),
                        "The public project copy is missing.",
                    )
                    self.data["versions"]["dashboard"]["project_hash"] = project_hash
                self.data["assets"] = self.host.assets
                require(
                    len(json.dumps(self.data, indent=2)) < 115000,
                    "File list is too large for one release record.",
                )
                self.host.approve_source(revision)
                for site in sites:
                    self._expect(site, "before")
                if approved is None:
                    self._record("rehearsed")
                    return self.path
                for site in sites:
                    self._record("uploading", site)
                    pair = self.data["versions"][site]
                    version = self.host.upload(site)
                    require(
                        VERSION.fullmatch(version) and version != pair["before"], "Unexpected new version."
                    )
                    pair["next"] = version
                    self.host.validate(site, version, pair["settings"])
                    self._expect(site, "before")
                for site in sites:
                    self.host.approve_source(revision)
                    self._expect(site, "before")
                    self.data["attempted"].append(site)
                    self._record("publishing", site)
                    self.host.promote(site, self.data["versions"][site]["next"])
                    self._expect(site, "next", True)
                    self._record("verifying", site)
                    count = self.host.check(site, revision)
                    require(type(count) is int and count > 0, "Missing release evidence.")
                    self.data["files"][site] = count
                for site in sites:
                    self._expect(site, "next")
                self._record("verified")
                return self.path
            except (Exception, KeyboardInterrupt) as error:
                if self.data["attempted"]:
                    self._recover()
                else:
                    self._record("stopped")
                if isinstance(error, Stop):
                    raise
                raise Stop(
                    "Release stopped. See the private release record for the last confirmed step."
                ) from None
