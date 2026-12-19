"""Manual Mac companion for the already installed, private rehearsal client.

No server, timer, account provisioning, new credentials, customer URL or
automatic retry. Only scoped workspace practice checks are accepted.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import uuid
from pathlib import Path

ROOT = Path.home() / ".lazynext" / "rehearsal"


class Stopped(Exception):
    pass


def require(ok):
    if not ok:
        raise Stopped()


def call(command, issue, *args):
    for file in (ROOT, ROOT / "check"):
        require(
            not file.is_symlink()
            and file.stat().st_uid == os.getuid()
            and file.stat().st_mode & 0o077 == 0
        )
    proc = subprocess.run(
        [str(ROOT / "check"), command, issue, *map(str, args)],
        capture_output=True,
        text=True,
        timeout=210,
        cwd=ROOT,
        check=False,
        env={
            k: os.environ[k]
            for k in ("HOME", "PATH", "TMPDIR", "LANG")
            if k in os.environ
        },
    )
    require(proc.returncode == 0)
    value = json.loads(proc.stdout)
    require(value.get("practice_only") is True)
    return value


def run(issue, ask, invoke=call):
    require(re.fullmatch(r"LN-[a-f0-9]{32}", issue))
    initial = invoke("status", issue)
    require(initial.get("space") == "lazynext-rehearsal" and initial.get("id") == issue)
    build = initial.get("build", "")
    require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}", build))
    stage, revision = initial["status"], initial["revision"]
    require(type(revision) is int and 1 <= revision <= 501)
    if stage == "proposed":
        return "Approve the practice version in Release checks first. Nothing was submitted."
    if stage == "accepted":
        return "This practice check was already accepted. Refresh the job in your workspace."
    if stage == "revoked":
        if not ask(
            "The owner stopped this check. Remove only its synthetic receipts from the private test list?",
            "Clear receipts",
        ):
            return "The test list is unchanged."
        cleared = invoke("clear-inbox", issue, revision)
        require(isinstance(cleared.get("empty_traces"), int))
        return "The private test list was checked. You can now erase this check in Release checks."
    if stage == "authorized":
        if not ask(
            "Run the approved private example for " + build + "?\n\n"
            "This tries the practice form once at each of two screen sizes and checks the test list. "
            "No email is sent. Please wait for the result.",
            "Run practice",
        ):
            return "No form was submitted."
        result = invoke("browser", issue, revision)
        require(result.get("id") == issue and result.get("release") == build)
        revision = result["revision"]
        stage = "awaiting"
    if stage == "awaiting":
        result = invoke("observe", issue, revision)
        require(
            result.get("id") == issue
            and result.get("release") == build
            and not result.get("interrupted")
        )
        revision = result["revision"]
    elif stage != "verified":
        return "This check needs attention in Release checks. No form was resubmitted."
    report = invoke("review", issue)
    require(
        report.get("revision") == revision
        and report.get("release") == build
        and report.get("id") == issue
    )
    readings = report.get("readings", [])
    if (
        report.get("status") != "verified"
        or [r.get("width") for r in readings] != [390, 1280]
        or not all(
            r.get("browser") == "confirmed"
            and r.get("matches") == 1
            and r.get("other") == 0
            and r.get("available") is True
            for r in readings
        )
    ):
        return "At least one result could not be confirmed. No approval was recorded. Inspect Release checks."
    if not ask(
        "Both screen sizes showed the expected reply. Each attempt reached the right test list once.\n\n"
        "Record a practice decision? A different person must still review the job before handover. "
        "This cannot approve a customer website.",
        "Accept practice",
    ):
        return "The result is ready. No decision was recorded."
    result = invoke("simulate-accept", issue, revision, "practice-" + uuid.uuid4().hex)
    require(
        result.get("practice") == "simulate-accept"
        and result.get("revision") == revision + 1
    )
    check = invoke("status", issue)
    require(
        check.get("id") == issue
        and check.get("status") == "accepted"
        and check.get("revision") == revision + 1
    )
    return "Practice decision confirmed. Open the workspace job and click Refresh. The job still needs its own review."


def dialog(message, label, entry=False):
    # All content is passed as argv. No user text is interpreted by AppleScript.
    code = """
    on run argv
        set prompt to item 1 of argv
        set actionLabel to item 2 of argv
        try
            if item 3 of argv is "input" then
                set response to display dialog prompt default answer "" with title "Lazynext Practice" buttons {"Cancel", actionLabel} default button actionLabel cancel button "Cancel"
                return text returned of response
            else if actionLabel is "Done" then
                display dialog prompt with title "Lazynext Practice" buttons {"Done"} default button "Done"
            else
                display dialog prompt with title "Lazynext Practice" buttons {"Cancel", actionLabel} default button "Cancel" cancel button "Cancel"
            end if
            return "confirmed"
        on error number -128
            return ""
        end try
    end run
    """
    result = subprocess.run(
        ["/usr/bin/osascript", "-", message, label, "input" if entry else "choice"],
        input=code,
        text=True,
        capture_output=True,
        check=False,
    )
    require(result.returncode == 0)
    return result.stdout.strip()


def main():
    issue = dialog(
        "Paste the check reference from your signup practice job. Never paste a password or access code.",
        "Check status",
        True,
    )
    if not issue:
        return
    if not re.fullmatch(r"LN-[a-f0-9]{32}", issue):
        dialog(
            "Use Copy check reference in your signup practice job. No action was taken.",
            "Done",
        )
        return
    try:
        message = run(issue, lambda question, yes: dialog(question, yes) == "confirmed")
    except (
        OSError,
        ValueError,
        TypeError,
        KeyError,
        Stopped,
        subprocess.SubprocessError,
    ):
        message = (
            "The check stopped. Refresh Release checks to see what happened before trying anything else. "
            "Nothing was retried automatically."
        )
    dialog(message, "Done")


if __name__ == "__main__":
    main()
