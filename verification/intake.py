"""Compile the controlled section of a private Markdown issue. No external I/O."""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from datetime import UTC, datetime
from pathlib import Path

from . import DISPLAY_WIDTHS, RUNNER_VERSION, STABLE_MS, WIDTHS
from .transport import Stopped, origin

CODES = (
    "source",
    "space",
    "destination",
    "release",
    "reviewer",
    "owner",
    "incidentOwner",
    "scopeRef",
    "rollbackRef",
    "independentBuildRef",
)
FIELDS = {
    "protocol",
    "mode",
    "origin",
    "identity",
    "action",
    "validFrom",
    "expiresAt",
    "windowSeconds",
    "retainDays",
    "maxRuns",
    "budget",
    "journeys",
    "safetyRef",
    "erasureRef",
    *CODES,
}
JOURNEY = {
    "issue",
    "task",
    "role",
    "kind",
    "path",
    "form",
    "labels",
    "button",
    "confirmation",
}
BLOCK = re.compile(
    r"^```lazynext-release[ \t]*\n(.*?)\n```[ \t]*$", re.MULTILINE | re.DOTALL
)
PLACEHOLDERS = {
    "unset",
    "none",
    "unknown",
    "placeholder",
    "pending",
    "replace",
    "todo",
    "false",
    "true",
    "na",
}


def unique(pairs):
    data = dict(pairs)
    if len(data) != len(pairs):
        raise Stopped(
            "A field occurs more than once. Clarify the request before continuing."
        )
    return data


def read_json(file: Path, limit=65536):
    if file.stat().st_size > limit:
        raise Stopped("The local record exceeds its size limit.")
    return json.loads(file.read_bytes(), object_pairs_hook=unique)


def from_markdown(text: str) -> dict:
    """Ignore prose as untrusted. Never feed it to a shell, a model or a browser."""
    blocks = BLOCK.findall(text.replace("\r\n", "\n"))
    if len(text) > 65536 or len(blocks) != 1 or text.count("```lazynext-release") != 1:
        raise Stopped(
            "Keep one complete release block in the private issue. Check the template."
        )
    try:
        return json.loads(blocks[0], object_pairs_hook=unique)
    except (ValueError, RecursionError):
        raise Stopped("The release block needs valid structured data.") from None


def digest(data) -> str:
    return hashlib.sha256(
        json.dumps(
            data,
            ensure_ascii=False,
            sort_keys=True,
            allow_nan=False,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()


def number(value, low, high):
    return type(value) is int and low <= value <= high


def identifier(value):
    return bool(
        isinstance(value, str)
        and value.lower() not in PLACEHOLDERS
        and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}", value)
    )


def label(value):
    return bool(
        isinstance(value, str)
        and 1 <= len(value) <= 80
        and value == value.strip()
        and value.lower() not in PLACEHOLDERS
        and unicodedata.category(value[0])[0] in {"L", "N"}
        and all(
            unicodedata.category(c)[0] in {"L", "N", "M"} or c in " '’.,?!()_&-"
            for c in value
        )
    )


def expiry(value):
    if not isinstance(value, str) or not re.fullmatch(
        r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", value
    ):
        return None
    try:
        return int(datetime.fromisoformat(value).timestamp() * 1000)
    except (ValueError, OverflowError, OSError):
        return None


def now_ms():
    return int(datetime.now(UTC).timestamp() * 1000)


def compile_issue(data: dict, *, now=None, reviewing=False) -> dict:
    """Return questions, never a partial proposal. References are not authority."""
    now = now_ms() if now is None else now
    questions = []

    def ask(condition, question):
        if not condition:
            questions.append(question)

    if not isinstance(data, dict):
        return {
            "status": "clarify",
            "questions": ["Use a single structured release request."],
        }
    ask(
        not (set(data) - FIELDS),
        "Remove unrecognized fields. Keep private case notes outside the block.",
    )
    ask(
        data.get("protocol") == "release/1",
        "Confirm this version of the acceptance protocol.",
    )
    for k in CODES:
        ask(identifier(data.get(k)), "Supply the agreed reference for " + k + ".")
    if data.get("mode") == "pilot":
        for key in ("safetyRef", "erasureRef"):
            ask(identifier(data.get(key)), "Record an independent reference for " + key + ".")
    else:
        ask(not any(k in data for k in ("safetyRef", "erasureRef")),
            "Keep client approval and deletion records out of synthetic rehearsals.")
    ask(
        str(data.get("owner")).casefold() != str(data.get("reviewer")).casefold(),
        "Who can review independently of the delivery owner?",
    )
    ask(
        data.get("action") == "keyboard-and-one-test-receipt-per-width",
        "Authorize only the keyboard journey and one test receipt per width.",
    )
    ask(
        data.get("identity") == "synthetic-only",
        "Confirm synthetic test identities only.",
    )
    try:
        preview = origin(data.get("origin", ""), data.get("mode"))
        ask(
            not preview.endswith(".invalid")
            and not re.search(r"\.invalid(:\d+)?$", preview),
            "Replace the example preview with the approved test origin.",
        )
    except (Stopped, TypeError, AttributeError):
        ask(
            False,
            "Which exact isolated preview origin is approved? Check the requested mode.",
        )
    window = data.get("windowSeconds")
    acceptable = number(window, 1 if data.get("mode") == "fixture" else 5, 300)
    ask(acceptable, "Agree on the complete observation window in seconds.")
    until = expiry(data.get("expiresAt"))
    start = expiry(data.get("validFrom"))
    ask(
        until and start and 0 < until - start <= 86400000,
        "Agree on a release review window of at most 24 hours in UTC.",
    )
    ask(
        until
        and start
        and (
            reviewing
            or until
            > max(start, now)
            + max(300000, ((window if acceptable else 300) + 90) * 1000)
        ),
        "Supply the UTC end of the approval, with enough time to complete the observation.",
    )
    ask(number(data.get("retainDays"), 1, 90), "Agree on retention of 1 to 90 days.")
    ask(
        number(data.get("maxRuns"), 1, 2),
        "Limit each pilot journey to one or two runs.",
    )
    budget = data.get("budget")
    paths = data.get("journeys")
    ask(
        isinstance(budget, dict)
        and set(budget) == {"runSlots", "humanMinutes", "directCents"}
        and number(budget.get("runSlots"), 1, 3)
        and isinstance(paths, list) and budget["runSlots"] == len(paths)
        and number(budget.get("humanMinutes"), 1, 10080)
        and number(budget.get("directCents"), 0, 10000000),
        "Reserve exactly one run per agreed form. Set labor and other cost limits before testing.",
    )
    if (
        not isinstance(paths, list)
        or not 1 <= len(paths) <= 3
        or not all(isinstance(j, dict) for j in paths)
    ):
        questions.append("Name the changed form and up to two other agreed forms.")
    else:
        ask(
            [j.get("role") for j in paths].count("changed") == 1
            and [j.get("role") for j in paths].count("regression") == len(paths) - 1,
            "Which one form changed and which other forms need rechecking?",
        )
        issues = set()
        controls = set()
        for index, j in enumerate(paths, 1):
            prefix = f"Journey {index}. "
            ask(not (set(j) - JOURNEY), prefix + "Remove unrelated fields.")
            for k in ("issue", "task", "form"):
                ask(identifier(j.get(k)), prefix + "Supply a short code for " + k + ".")
            if identifier(j.get("issue")):
                issues.add(j["issue"].casefold())
            ask(
                j.get("kind") in ("newsletter", "inquiry", "booking", "support"),
                prefix + "Choose the purpose of the email-only form.",
            )
            path = j.get("path")
            if (
                isinstance(path, str)
                and len(path) <= 150
                and path != "/REPLACE"
                and re.fullmatch(r"/(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]*", path)
            ):
                if identifier(j.get("form")):
                    controls.add((path, j["form"]))
            else:
                questions.append(
                    prefix + "Which exact preview path has no query or identifier data?"
                )
            labels = j.get("labels")
            ask(
                isinstance(labels, list)
                and 1 <= len(labels) <= 3
                and all(label(v) for v in labels)
                and len(set(labels)) == len(labels),
                prefix + "Specify one to three distinct, approved visible field names.",
            )
            ask(
                label(j.get("button")), prefix + "What is the exact submit button name?"
            )
            ask(
                label(j.get("confirmation")),
                prefix + "What new confirmation should appear?",
            )
        ask(
            len(issues) == len(paths) and len(controls) == len(paths),
            "Use different checks and distinct path and form pairs.",
        )
    if questions:
        return {"status": "clarify", "questions": questions}

    checks = []
    for j in sorted(paths, key=lambda j: j["role"] != "changed"):
        proposal = {k: j[k] for k in sorted(JOURNEY - {"issue", "role"})}
        proposal.update({k: data[k] for k in ("reviewer", "maxRuns", "retainDays")})
        checks.append({"issue": j["issue"], "role": j["role"], "proposal": proposal})
    proof = {
        "protocol": data["protocol"],
        "source": data["source"],
        "release": data["release"],
        "validFrom": start,
        "expiresAt": until,
        "authority": {
            k: data[k]
            for k in (
                "owner",
                "incidentOwner",
                "scopeRef",
                "rollbackRef",
                "independentBuildRef",
            )
        },
        "scope": {
            k: data[k]
            for k in (
                "space",
                "origin",
                "mode",
                "destination",
                "reviewer",
                "windowSeconds",
            )
        },
        "action": data["action"],
        "identity": data["identity"],
        "budget": budget,
        "widths": list(WIDTHS),
        "displayOnly": list(DISPLAY_WIDTHS),
        "confirmationMs": STABLE_MS,
        "runner": RUNNER_VERSION,
        "checks": checks,
        "maxSubmissions": len(checks) * len(WIDTHS),
    }
    if data["mode"] == "pilot":
        proof["authority"].update(safetyRef=data["safetyRef"], erasureRef=data["erasureRef"])
    return {"status": "requires_human_review", "digest": digest(proof), "plan": proof}
