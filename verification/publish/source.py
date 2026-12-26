"""Prepare a named main-branch revision in a fresh directory, away from company secrets."""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import sys
import time

from .engine import require, REV, Stop
from .project import REPOSITORY, project_copy

GIT_URL = "https://github.com/" + REPOSITORY + ".git"
TOP = Path(__file__).resolve().parents[2]


def clean_env(**values):
    return {
        **{
            k: os.environ[k]
            for k in ("HOME", "USER", "LOGNAME", "PATH", "TMPDIR", "LANG")
            if k in os.environ
        },
        "WRANGLER_SEND_METRICS": "false",
        "NEXT_TELEMETRY_DISABLED": "1",
        "GH_PROMPT_DISABLED": "1",
        "GIT_TERMINAL_PROMPT": "0",
        "NO_COLOR": "1",
        "CI": "true",
        **values,
    }


def tool(command, cwd: Path, *, timeout=180, env=None, output=None):
    try:
        run = subprocess.run(
            command,
            cwd=cwd,
            timeout=timeout,
            env=env or clean_env(),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
    except (OSError, subprocess.TimeoutExpired):
        raise Stop("A release tool did not finish. Check the installation and connection.") from None
    if output:
        output.write_bytes(run.stdout)
    # Service output can contain identifiers or temporary links. Do not copy it to reports.
    require(run.returncode == 0, "The " + Path(command[0]).name + " step failed. Review the local checks.")
    return run.stdout.decode("utf-8", "replace").strip()


def github(path: str):
    return json.loads(tool(["gh", "api", "--hostname", "github.com", "repos/" + REPOSITORY + path], TOP))


def latest():
    head = github("/commits/main")
    require(REV.fullmatch(head["sha"]), "GitHub did not confirm a version.")
    return head["sha"], " ".join(head["commit"]["message"].split())[:150]


def check_ci(revision, api=github, *, attempts=1, sleep=time.sleep):
    # A single owner confirmation may arrive while GitHub is still checking
    # this revision. Never transfer that decision to a different commit.
    for attempt in range(attempts):
        require(
            REV.fullmatch(revision) and api("/commits/main")["sha"] == revision,
            "The latest version changed. Review it again.",
        )
        runs = api("/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=" + revision)[
            "workflow_runs"
        ]
        require(len(runs) <= 1, "More than one workflow matched this version. Review the checks.")
        if runs and runs[0].get("status") not in {
            "requested",
            "pending",
            "queued",
            "waiting",
            "in_progress",
        }:
            break
        if attempt + 1 < attempts:
            if not attempt:
                print("Waiting for GitHub to check the approved version.", flush=True)
            sleep(15)
    else:
        raise Stop("GitHub has not finished checking this version. No new version was approved.")
    r = runs[0]
    require(
        r["head_sha"] == revision
        and r["event"] == "push"
        and r["head_branch"] == "main"
        and r["repository"]["full_name"] == REPOSITORY
        and r["head_repository"]["full_name"] == REPOSITORY
        and r["status"] == "completed"
        and r["conclusion"] == "success"
        and r["path"] == ".github/workflows/ci.yml"
        and type(r["id"]) is int,
        "The main release checks have not passed.",
    )
    jobs = api(f"/actions/runs/{r['id']}/jobs?filter=latest")
    require(
        jobs["total_count"] == len(jobs["jobs"]) == 3
        and {j["name"] for j in jobs["jobs"]} == {"python", "worker", "dashboard"}
        and all(
            j["conclusion"] == "success" and j["head_sha"] == revision and j["run_id"] == r["id"]
            for j in jobs["jobs"]
        ),
        "A required job was missing, skipped or failed.",
    )
    return r["id"]


def extract(revision: str, dest: Path):
    require(REV.fullmatch(revision), "Use the full revision.")
    require(tool(["git", "remote", "get-url", "origin"], TOP) == GIT_URL, "Check the project origin.")
    tool(["git", "fetch", "--quiet", "--no-tags", "--no-recurse-submodules", "origin", "main"], TOP)
    require(tool(["git", "rev-parse", "FETCH_HEAD"], TOP) == revision, "The release has changed.")
    dest.mkdir(mode=0o700)
    archive = dest.parent / "approved.tar"
    tool(["git", "archive", "--format=tar", "--output=" + str(archive), revision], TOP)
    with tarfile.open(archive, "r:") as source:
        for item in source:
            path = Path(item.name)
            require(
                not path.is_absolute()
                and ".." not in path.parts
                and (item.isfile() or item.isdir())
                and path.name not in {".npmrc", ".git", ".env", ".dev.vars", "node_modules"}
                and not (
                    path.name.startswith((".env.", ".dev.vars.")) and not path.name.endswith(".example")
                ),
                "A private setting or unexpected file was found in the source.",
            )
        source.extractall(dest, filter="data")
    archive.unlink()


def digest(data) -> str:
    return hashlib.sha256(json.dumps(data, separators=(",", ":"), sort_keys=True).encode()).hexdigest()


def contents(folder: Path):
    items = {}
    require(folder.is_dir() and not folder.is_symlink(), "Missing release files.")
    for file in folder.rglob("*"):
        require(not file.is_symlink(), "Unexpected link in a release.")
        if file.is_file():
            key = file.relative_to(folder).as_posix()
            require(
                not re.search(
                    r"(^|/)(?:\.env|\.dev\.vars|\.git|\.delivery|private/|backups?/)|\.(?:age|pem|sql|sqlite|log)$",
                    key,
                    re.IGNORECASE,
                ),
                "Private files cannot be published.",
            )
            items[key] = hashlib.sha256(file.read_bytes()).hexdigest()
    require(items, "No software found.")
    return items


def dependencies(folder: Path):
    packages = json.loads((folder / "package-lock.json").read_text())["packages"]

    def pinned(key, entry):
        if entry.get("inBundle") is True and "resolved" not in entry:
            parent = key.rpartition("/node_modules/")[0]
            return bool(parent and parent in packages and pinned(parent, packages[parent]))
        return entry.get("resolved", "").startswith("https://registry.npmjs.org/") and entry.get(
            "integrity", ""
        ).startswith("sha512-")

    require(
        all(pinned(key, entry) for key, entry in packages.items() if key),
        "Unexpected source in the dependency lock.",
    )
    tool(
        ["npm", "ci", "--prefer-offline", "--ignore-scripts", "--no-audit", "--no-fund"],
        folder,
        timeout=600,
    )


def build_stamp(directory: Path, revision: str):
    # Some dependency directories are themselves named "*.js". Only built
    # files can carry a stamp. The owner API checks it again after activation.
    return any(
        js.is_file() and not js.is_symlink() and revision.encode() in js.read_bytes()
        for js in directory.rglob("*.js")
    )


def prepare_code(revision: str, sites: list[str], directory: Path) -> str | None:
    require(
        shutil.disk_usage(directory.parent).free > 3 * 1024**3,
        "Free at least 3 GB before preparing a release.",
    )
    require(tool(["node", "-v"], TOP).startswith("v24."), "Choose Node 24 to publish.")
    extract(revision, directory)
    # Build and test with a clean environment. No Cloudflare or dashboard
    # credentials, company .env file, private archive or local branch changes.
    worker, dashboard = directory / "worker", directory / "dashboard"
    print("Checking dependencies and company software.", flush=True)
    dependencies(worker)
    tool([str(worker / "node_modules/.bin/tsc"), "--noEmit"], worker)
    if "workspace" in sites:
        tool(["node", "--test", "test/workspace.test.mjs", "test/workspace-advice.test.mjs"], worker)
    if "public" in sites:
        print("Checking the public site and isolated handover.", flush=True)
        tool(["make", "site-test", "PY=" + sys.executable], directory, timeout=600)
    if "dashboard" in sites:
        print("Checking private owner pages and test payment handling.", flush=True)
        tool(["node", "--test", "test/billing-webhook.test.mjs", "test/dashboard-outbound.test.mjs"], worker)
        dependencies(dashboard)
        tool(["node", "--test"], dashboard)
        tool(["npm", "run", "lint", "--", "--max-warnings", "0"], dashboard, timeout=360)
        snapshot = project_copy(revision, directory, github)
        tool(
            ["npm", "run", "build:worker"],
            dashboard,
            timeout=600,
            env=clean_env(
                NEXT_PUBLIC_LAZYNEXT_REVISION=revision,
                LAZYNEXT_PUBLIC_PROJECT=snapshot,
            ),
        )
        require((dashboard / ".open-next/assets/_next").is_dir(), "Owner pages were not built.")
        print("Testing the built owner pages with invented orders and a temporary login.", flush=True)
        tool(
            [sys.executable, "scripts/check_owner_tools.py"],
            directory,
            timeout=240,
            env=clean_env(PYTHONPATH=str(directory), PYTHONDONTWRITEBYTECODE="1"),
        )
        # Stamped as a build-time constant in the owner-only version route.
        require(
            build_stamp(dashboard / ".open-next", revision),
            "The dashboard version could not be identified.",
        )
        return snapshot
    return None
