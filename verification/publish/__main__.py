"""Explicit Mac or command-line approval. No background listener or standing approval."""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx
from dotenv import dotenv_values

from .cloud import Cloud
from .engine import PENDING, REV, SITES, Publish, Stop, private_dir, read, require
from .source import TOP, clean_env, latest

HISTORY = Path.home() / "Lazynext" / "Release records"


def question(title, text, buttons):
    require(sys.platform == "darwin", "Use the command line on this computer.")
    # Commit messages are arguments, never AppleScript source or shell commands.
    script = """
    on run argv
        set choices to items 3 thru -1 of argv
        activate
        return button returned of (display dialog (item 2 of argv) with title (item 1 of argv) buttons choices default button 1)
    end run
    """
    proc = subprocess.run(
        ["/usr/bin/osascript", "-e", script, title, text, *buttons],
        env=clean_env(),
        capture_output=True,
        text=True,
    )
    return proc.stdout.strip() if proc.returncode == 0 else "Close"


def menu(history, prompt=question, head=latest):
    receipts = [(p, read(p)) for p in sorted(history.glob("*.json"), reverse=True)]
    last = next(((p, d) for p, d in receipts if d["status"] in PENDING | {"verified", "restored"}), None)
    pending = bool(last and last[1]["status"] in PENDING)
    options = ["Close"]
    text = "Open a tested update or inspect a previous release.\nNo change happens until you confirm the version."
    if last:
        _, prev = last
        text += (
            "\n\nLast release   "
            + prev["revision"][:12]
            + "\n"
            + prev["status"].replace("-", " ").capitalize()
        )
        if prev["status"] != "restored":
            options.append("Review release" if prev["status"] == "verified" else "Review recovery")
    if pending:
        text += "\nFinish checking this release before starting another."
    else:
        options.append("Review update")
    choice = prompt("Lazynext releases", text, options)
    if choice in ("Review release", "Review recovery") and last and choice in options:
        path, rec = last
        detail = (
            "Check this release or restore the software from before it.\n\n"
            + rec["revision"]
            + "\nSites   "
            + ", ".join(rec["attempted"])
            + "\nOnly versions recorded here can change. Saved content, purchases and databases stay as they are."
        )
        buttons = (
            ["Close", "Check sites", "Restore"] if rec["status"] == "verified" else ["Close", "Restore"]
        )
        action = prompt("Review this release", detail, buttons)
        if action == "Check sites" and "Check sites" in buttons:
            return "verify", rec["revision"], rec["sites"], path
        if action == "Restore":
            return "restore", rec["revision"], rec["sites"], path
    elif choice == "Review update" and not pending:
        sha, title = head()
        text = (
            "Latest GitHub version\n"
            + title
            + "\n"
            + sha
            + "\n\nThe public website, owner dashboard and private workspace will be checked together. "
            "Publish changes all three only after the checks pass. If a site check fails, Lazynext will try "
            "to restore the previous software. Keep this Mac awake."
        )
        action = prompt("Review this version", text, ["Close", "Check only", "Publish"])
        if action in ("Check only", "Publish"):
            return ("publish" if action == "Publish" else "check"), sha, list(SITES), None
    return None


def execute(mode, sha, sites, receipt, settings_path, history=HISTORY):
    require(REV.fullmatch(sha), "Choose an exact 40-character revision.")
    require(
        settings_path.is_file()
        and not settings_path.is_symlink()
        and settings_path.stat().st_uid == os.getuid()
        and not settings_path.stat().st_mode & 0o077,
        "The settings file must be private and owned by this account.",
    )
    settings = dotenv_values(settings_path, interpolate=False)
    private_dir(history)
    with (
        TemporaryDirectory(prefix=".release-", dir=history) as td,
        httpx.Client(
            headers={"user-agent": "Lazynext-Release/1.0", "cache-control": "no-cache"},
            follow_redirects=False,
            trust_env=False,
            timeout=35,
        ) as client,
    ):
        cloud = Cloud(settings, Path(td) / "source", sha, client)
        release = Publish(cloud, history, notify=lambda s: print(s, flush=True))
        if mode == "verify":
            release.verify(receipt, sha)
            return receipt
        if mode == "restore":
            release.restore(receipt, sha)
            return receipt
        require(mode in {"check", "publish"}, "Choose a release action.")
        return release.run(sha, sites, approved=sha if mode == "publish" else None)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--settings", type=Path, default=TOP / ".env")
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("menu")
    commands.add_parser("latest")
    for mode in ("publish", "check"):
        command = commands.add_parser(mode)
        command.add_argument("--approve" if mode == "publish" else "--revision", dest="sha", required=True)
        command.add_argument("--sites", nargs="+", choices=SITES, required=True)
    verify = commands.add_parser("verify")
    verify.add_argument("--receipt", type=Path, required=True)
    restore = commands.add_parser("restore")
    restore.add_argument("--approve", dest="sha", required=True)
    restore.add_argument("--receipt", type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.action == "latest":
            print(latest()[0])
            return 0
        private_dir(HISTORY)
        if args.action == "menu":
            selection = menu(HISTORY)
            if not selection:
                return 0
        elif args.action == "verify":
            require(args.receipt.parent == HISTORY, "Choose a local release record.")
            selection = "verify", read(args.receipt)["revision"], None, args.receipt
        else:
            selection = args.action, args.sha, getattr(args, "sites", []), getattr(args, "receipt", None)
        receipt = execute(*selection, args.settings)
        status = read(receipt)["status"]
        result = {
            "verified": "Published and checked.",
            "rehearsed": "Checks passed. Nothing published.",
            "restored": "Previous software confirmed.",
        }[status]
        notice = (
            "The release is still serving and its checks passed. No changes made."
            if selection[0] == "verify"
            else result + "\nRecord saved in Lazynext → Release records.\n" + receipt.name
        )
        print(notice)
        if args.action == "menu":
            question("Lazynext releases", notice, ["Close"])
        return 0
    except (Exception, KeyboardInterrupt) as exc:
        message = (
            str(exc)
            if isinstance(exc, Stop)
            else "Could not confirm the release. Check your connection and the private release record."
        )
        print(message, file=sys.stderr)
        if args.action == "menu":
            question(
                "Please check the release",
                message + "\nOpen Lazynext releases again to check recovery.",
                ["Close"],
            )
        return 1


if __name__ == "__main__":
    sys.exit(main())
