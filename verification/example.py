"""Build a redacted sample from disposable examples. No source file or endpoint argument."""
from __future__ import annotations

import json

from . import DISPLAY_WIDTHS, RUNNER_VERSION, STABLE_MS, WIDTHS
from .browser import run_browser
from .demo import walkthrough
from .fixtures import fixture
from .receipts import observe
from .report import current_display, verify
from .transport import Stopped


def sample() -> dict:
    audit = walkthrough(lambda *_: None)
    entries = verify(audit, audit["head"])
    answers = [item for item, event in zip(entries, audit["events"], strict=True)
               if event["action"] == "receipts"]
    if len(answers) != 2 or entries[-1]["status"] != "accepted":
        raise Stopped("Incomplete rehearsal.")
    runs = []
    for i, ticket in enumerate(answers):
        run, spec = ticket["run"], ticket["spec"]
        if not (spec["mode"] == "fixture" and spec["task"] == "WEB-41"
                and run["release"] == f"build-{101+i}" and run["tool"]["runner"] == RUNNER_VERSION
                and ticket["status"] == ["blocked", "verified"][i]
                and [p["width"] for p in run["probes"]] == list(WIDTHS)):
            raise Stopped("Unexpected example.")
        evidence = []
        for probe in run["probes"]:
            b, r = probe["browser"], probe["receipt"]
            label = spec["labels"][b["labelIndex"]]
            if not (current_display(b) and label == ["Email", "Work email"][i] and b["signal"] == "confirmed"
                    and r["available"] and r["matches"] == i and not r["other"]):
                raise Stopped("Unexpected evidence.")
            evidence.append({"width": probe["width"], "browser": "confirmed", "label": label,
                             "matching_receipts": i, "other_destinations": 0})
        runs.append({"release": run["release"], "result": ticket["status"], "reason": ticket["reason"],
                     "evidence": evidence})
    with fixture("inbox_offline") as f:
        f.propose("unclear")
        f.approve("unclear", 1)
        run_browser(f.client("browser"), "unclear", f.preview)
        observe(f.client("receiver"), "unclear", f.inbox, f.site.sink_key, "qa-list")
        if f.client("reviewer").get("review", "unclear")["status"] != "unknown":
            raise Stopped("An offline destination must stay unknown.")
    return {
        "synthetic": True, "protocol": audit["protocol"], "issue": "WEB-41",
        "environment": "loopback test inbox", "form": "Newsletter signup",
        "windowSeconds": answers[0]["spec"]["windowSeconds"],
        "browser": answers[0]["run"]["tool"]["browser"], "runner": RUNNER_VERSION,
        "displayOnly": list(DISPLAY_WIDTHS), "confirmationMs": STABLE_MS,
        "original": runs[0], "response": "Reconcile and inspect routing. Draft repair only. Fresh permission to retest.",
        "retest": runs[1], "review": "simulated", "customer_accepted": False,
        "unresolved_example": {"source": "separate fixture", "case": "inbox_offline", "result": "unknown",
                               "action": "Reconcile destination before retry."},
    }


if __name__ == "__main__":
    print(json.dumps(sample(), indent=2))
