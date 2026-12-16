"""Two supervised release reviews, three journeys per review, disposable local data."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

from .browser import launch, run_browser
from .fixtures import PROPOSAL, fixture
from .intake import compile_issue, from_markdown, now_ms
from .receipts import observe
from .release import assess, stage, write_review
from .report import decision, handover, private_file
from .transport import Stopped


def request(preview: str, version: str, *, start=None):
    def time_at(ms):
        return datetime.fromtimestamp(ms / 1000, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")

    start = now_ms() if start is None else start
    journeys = []
    for i, (path, name) in enumerate(
        [("/landing", "newsletter"), ("/library", "guides"), ("/updates", "updates")]
    ):
        journeys.append(
            {
                "issue": f"check-{i + 1}",
                "task": f"WEB-{41 + i}",
                "role": "changed" if i == 0 else "regression",
                "kind": "newsletter",
                "path": path,
                "form": name,
                "labels": PROPOSAL["labels"].copy(),
                "button": "Subscribe",
                "confirmation": "Subscribed",
            }
        )
    return {
        "protocol": "release/1",
        "mode": "fixture",
        "source": "GH-41",
        "space": "agency-a",
        "origin": preview,
        "destination": "qa-list",
        "release": version,
        "reviewer": "review-1",
        "owner": "delivery-1",
        "incidentOwner": "qa-2",
        "scopeRef": "fixture-" + version,
        "rollbackRef": "undo-1",
        "independentBuildRef": "release-" + version,
        "validFrom": time_at(start),
        "expiresAt": time_at(start + 3600000),
        "identity": "synthetic-only",
        "action": "keyboard-and-one-test-receipt-per-width",
        "windowSeconds": 1,
        "retainDays": 7,
        "maxRuns": 2,
        "budget": {"runSlots": 3, "humanMinutes": 90, "directCents": 1000},
        "journeys": journeys,
    }


def markdown(data):
    return (
        "# Synthetic review\n\n```lazynext-release\n"
        + json.dumps(data, indent=2)
        + "\n```\n"
    )


def exercise(directory: Path):
    from playwright.sync_api import sync_playwright

    directory.mkdir(mode=0o700, parents=True)
    summaries = []
    with fixture("control", limit=6, stored=True) as f, sync_playwright() as pw:
        browser = launch(pw)
        operator = f.client("operator")
        reviewer = f.client("reviewer")
        try:
            for trial in (1, 2):
                version = f"build-{100 + trial}"
                f.site.release = version
                f.site.scenario = "control" if trial == 1 else "redesign"
                f.site.preview_forms = {
                    "/library": ("guides", "new_layout"),
                    "/updates": ("updates", "silent_drop" if trial == 1 else "moved"),
                }
                issue_body = markdown(request(f.preview, version))
                compiled = compile_issue(from_markdown(issue_body))
                plan = compiled["plan"]
                out = directory / version
                out.mkdir(mode=0o700)
                evidence = out / "evidence"
                evidence.mkdir(mode=0o700)
                private_file(out / "Issue.md", issue_body)
                private_file(out / "Plan.json", json.dumps(compiled, indent=2))
                docs = {}
                heads = {}
                for i, j in enumerate(plan["checks"], 1):
                    issue = j["issue"]
                    if trial == 1:
                        stage(operator, plan, issue)
                    current = operator.get("tickets", issue)
                    revision = current["revision"]
                    if trial == 2 and current["status"] == "blocked":
                        revision = operator.post(
                            issue,
                            revision,
                            "reconcile",
                            {
                                "reference": "check-routing",
                                "confirmed": True,
                            },
                        )["revision"]
                        revision = operator.post(
                            issue, revision, "repair", {"reference": "draft-44"}
                        )["revision"]
                    f.approve(issue, revision, permission=f"permit-{trial}-{i}")
                    run_browser(f.client("browser"), issue, f.preview, browser)
                    observe(
                        f.client("receiver"), issue, f.inbox, f.site.sink_key, "qa-list"
                    )
                    reviewed = reviewer.get("review", issue)
                    ack = operator.post(
                        issue,
                        reviewed["revision"],
                        "cost",
                        {
                            "run": reviewed["run"],
                            "humanMinutes": 7 if trial == 1 else 5,
                            "directCents": 0,
                        },
                    )
                    if reviewed["status"] == "verified":
                        ack = decision(
                            reviewer,
                            issue,
                            "accept",
                            run=reviewed["run"],
                            revision=ack["revision"],
                            reviewer="review-1",
                            reference=f"simulated-{trial}-{i}",
                        )
                    elif not (
                        trial == 1 and i == 3 and reviewed["status"] == "blocked"
                    ):
                        raise Stopped(
                            "Unexpected fixture result. Inspect the current run."
                        )
                    heads[issue] = ack["digest"]
                    docs[issue] = operator.get("export", issue)
                    private_file(
                        evidence / (issue + ".json"), json.dumps(docs[issue], indent=2)
                    )
                    private_file(
                        out / (issue + ".html"), handover(docs[issue], heads[issue])
                    )
                private_file(out / "Synthetic-heads.json", json.dumps(heads, indent=2))
                result = assess(plan, compiled["digest"], heads, docs)
                write_review(out / "summary", result)
                if (
                    result["accepted"] != trial + 1
                    or result["result"] != ("hold" if trial == 1 else "owner_review")
                    or f.site.observed_requests != 6 * trial
                    or result["observedEffort"]["runSlots"] != 3
                ):
                    raise Stopped("Review did not match the registered release set.")
                summaries.append(
                    {
                        "release": version,
                        "result": result["result"],
                        "accepted": result["accepted"],
                        "required": result["required"],
                        "simulated": True,
                    }
                )
        finally:
            browser.close()
        return {
            "mode": "synthetic",
            "reviews": summaries,
            "synthetic_posts": f.site.observed_requests,
            "deployment": False,
            "messages": 0,
            "customer_decisions": 0,
            "revenue": 0,
        }
