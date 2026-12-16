"""Drop a local browser report and recover its receipts after the real 90-second lease."""

from __future__ import annotations

import json
import time

from playwright.sync_api import sync_playwright

from verification.browser import Probe, launch
from verification.fixtures import fixture
from verification.receipts import observe
from verification.report import verify
from verification.transport import Stopped


def refused(fn):
    try:
        fn()
    except Stopped as error:
        if "(409)" in str(error):
            return
        raise
    raise AssertionError("An ineligible action was allowed.")


def exercise():
    with fixture(stored=True) as f:
        issue = "loss-1"
        owner, runner = f.client("operator"), f.client("browser")
        receiver, reviewer = f.client("receiver"), f.client("reviewer")
        f.propose(issue)
        f.approve(issue, 1)
        job = runner.get("jobs", issue)
        run = job["run"]
        claim = runner.post(issue, 2, "claim", {"run": run})

        def reserve(pair):
            runner.post(
                issue, 3, "arm", {**pair, "run": run, "release": job["release"]}
            )

        with sync_playwright() as api:
            chrome = launch(api)
            try:
                sent = Probe(job, claim["probes"][0], "fixture", reserve).check(chrome)
                assert sent["signal"] == "confirmed"
            finally:
                chrome.close()
        # No browser report or second form. The next actor knows only the ticket.
        assert f.site.observed_requests == 1
        latest = runner.get("jobs", issue)
        assert latest["status"] == "running"
        refused(lambda: receiver.get("jobs", issue))
        refused(lambda: runner.post(issue, 4, "claim", {"run": run}))
        remaining = (latest["leaseUntil"] - latest["now"]) / 1000
        assert 0 < remaining <= 90
        time.sleep(remaining + 0.1)
        refused(lambda: runner.get("jobs", issue))
        observed = observe(receiver, issue, f.inbox, f.site.sink_key, "qa-list")
        assert observed["interrupted"] is True
        assert [r["matches"] for r in observed["receipts"]] == [1, 0]
        assert all(r["available"] and not r["other"] for r in observed["receipts"])
        status = owner.get("tickets", issue)
        assert status["status"] == "unknown" and status["reconcile"] is True
        assert status["attempts"] == 1 and f.site.observed_requests == 1
        assert "reportedAt" not in status["current"]["run"]
        revision = status["revision"]
        refused(
            lambda: reviewer.post(
                issue,
                revision,
                "accept",
                {
                    "reference": "no-report",
                    "reviewer": "review-1",
                    "run": run,
                },
            )
        )
        refused(lambda: f.approve(issue, revision, permission="retry"))
        audit = owner.get("export", issue)
        history = verify(audit, status["digest"])
        assert len(history) == 5 and not any("review" in h for h in history)
        owner.post(
            issue, revision, "reconcile", {"reference": "examined", "confirmed": True}
        )
        refused(lambda: receiver.get("jobs", issue))
        return {
            "scope": "Loopback only. Dropped a browser report after one synthetic submission.",
            "browser_lease_seconds": 90,
            "submitted": f.site.observed_requests,
            "matches": [1, 0],
            "status": status["status"],
            "fresh_claim": "refused",
            "signoff": "refused",
            "retry_before_reconciliation": "refused",
            "observer_after_reconciliation": "refused",
            "revision_at_recovery": len(history),
        }


if __name__ == "__main__":
    print(json.dumps(exercise(), indent=2))
