"""Exercise both roles and the local test sink, including a refused review."""
from __future__ import annotations

from .browser import launch, run_browser
from .fixtures import fixture
from .receipts import observe
from .report import decision, verify
from .transport import Stopped


def walkthrough(log=print) -> dict:
    return _walkthrough(log, False)


def through_removal():
    """The same invented request, from initial failure through cleanup."""
    return _walkthrough(lambda *_: None, True)


def _walkthrough(log, clean):
    from playwright.sync_api import sync_playwright

    issue = "WEB-41"
    with fixture("silent_drop", stored=True) as f, sync_playwright() as api:
        operator, reviewer = f.client("operator"), f.client("reviewer")
        browser = launch(api)

        def check() -> dict:
            result = run_browser(f.client("browser"), issue, f.preview, browser)
            log(f'  {result["release"]} · Browser at 390 and 1280 px · ' + " / ".join(result["browser"]))
            observe(f.client("receiver"), issue, f.inbox, f.site.sink_key, "qa-list")
            current = reviewer.get("review", issue)
            log(f'  {current["title"]} · {current["next"]}')
            return current

        def cost(current: dict, minutes: int) -> int:
            return operator.post(issue, current["revision"], "cost", {
                "run": current["run"], "humanMinutes": minutes, "directCents": 0,
            })["revision"]

        try:
            log("1. Create a synthetic agency and approve one preview newsletter form.")
            f.propose(issue)
            f.approve(issue, 1)
            log("2. Reproduce a confirmation without delivery.")
            failed = check()
            if failed["status"] != "blocked" or any(c["result"] != "missing_receipt" for c in failed["checks"]):
                raise Stopped("The missing receipt was not caught.")
            log("3. Record simulated effort, reconcile the missing records and attach the draft repair.")
            revision = cost(failed, 9)
            revision = operator.post(issue, revision, "reconcile", {
                "reference": "fixture-reviewed", "confirmed": True,
            })["revision"]
            revision = operator.post(issue, revision, "repair", {"reference": "draft-42"})["revision"]
            log("4. Simulate a routing repair. Authorize the changed preview as a new release.")
            f.site.scenario, f.site.release = "redesign", "build-102"
            f.approve(issue, revision, permission="permit-2")
            passed = check()
            if passed["status"] != "verified":
                raise Stopped("The changed preview was not verified.")
            revision = cost(passed, 6)
            log("5. Record a simulated reviewer decision and check the exported history.")
            signoff = decision(reviewer, issue, "accept", run=passed["run"], revision=revision,
                               reviewer="review-1", reference="sample-only")
            audit = operator.get("export", issue)
            if verify(audit, signoff["digest"])[-1]["status"] != "accepted" or f.site.observed_requests != 4:
                raise Stopped("The evidence did not match the simulated review.")
            log("  Four synthetic submissions. Two missing on the first release, two delivered on the second.")
            log("  No live contacts, client work, credentials, payments or production changes.")
            if clean:
                from .closeout import _finish_fixture

                closing = _finish_fixture(f, issue, signoff["revision"], 4)
                return audit, signoff["digest"], closing
            return audit
        finally:
            browser.close()
