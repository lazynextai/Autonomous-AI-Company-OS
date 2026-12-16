"""The private sheet can propose a choice. The credential holder still records it."""

import json

import pytest
from playwright.sync_api import sync_playwright

from verification.benchmark import AXE
from verification.browser import launch, run_browser
from verification.fixtures import fixture
from verification.receipts import observe
from verification.reviewer import identity, options, record, sheet
from verification.transport import Stopped


def test_a_decision_needs_the_right_role_current_evidence_and_separate_confirmation(
    tmp_path,
):
    with fixture(stored=True) as f, sync_playwright() as api:
        owner = f.client("operator")
        reviewer = f.client("reviewer")
        issue = "rev-1"
        f.propose(issue)
        assert "data-review" not in sheet(reviewer.get("review", issue))
        f.approve(issue, 1)
        chromium = launch(api)
        try:
            run_browser(f.client("browser"), issue, f.preview, chromium)
            assert options(reviewer.get("review", issue)) == ()
            observe(f.client("receiver"), issue, f.inbox, f.site.sink_key, "qa-list")
            view = reviewer.get("review", issue)
            text = sheet(view)
            assert "data-review" in text and "127.0.0.1" not in text
            assert all(k not in text for k in [*f.keys.values(), *f.site.records])
            path = tmp_path / "private.html"
            path.write_text(text)
            errors = []

            def local(route):
                if route.request.url == path.as_uri():
                    return route.continue_()
                errors.append("Unexpected connection")
                route.abort()

            for width in [320, 768, 1440]:
                page = chromium.new_page(viewport={"width": width, "height": 870})
                page.on("pageerror", lambda e: errors.append(e.name))
                page.route("**/*", local)
                page.goto(path.as_uri())
                assert page.evaluate(
                    "document.documentElement.scrollWidth<=innerWidth+1"
                )
                page.evaluate(AXE.read_text() + "\n;void 0;")
                assert (
                    page.evaluate(
                        "async () => (await axe.run(document)).violations.map(x=>x.id)"
                    )
                    == []
                )
                button = page.get_by_role("button", name="Save a local draft")
                button.click()
                choice = page.get_by_role("radio", name="Accept this test result")
                assert choice.evaluate("el=>el===document.activeElement")
                page.keyboard.press("Space")
                button.click()
                assert "Enter a short" in page.get_by_role("status").inner_text()
                page.keyboard.type("decision-1")
                page.keyboard.press("Tab")
                with page.expect_download(timeout=3000) as event:
                    page.keyboard.press("Enter")
                draft = json.loads(event.value.path().read_text())
                assert draft == identity(view) | {
                    "action": "accept",
                    "reference": "decision-1",
                }
                assert "No decision" in page.get_by_role("status").inner_text()
                page.context.close()
            assert errors == []
        finally:
            chromium.close()

        arguments = {
            "head": view["digest"],
            "confirm": "accept",
            "reviewer": "review-1",
            "reference": "decision-1",
        }
        assert reviewer.get("review", issue) == view
        with pytest.raises(Stopped):
            record(owner, draft, **arguments)
        for key, value in [
            ("digest", "0" * 64),
            ("revision", True),
            ("revision", 2),
            ("reviewer", "other"),
            ("mode", "pilot"),
            ("run", "other"),
            ("space", "other"),
            ("action", "reject"),
            ("reference", "changed"),
            ("release", "another"),
            ("additional", 0),
        ]:
            with pytest.raises(Stopped):
                record(reviewer, draft | {key: value}, **arguments)
        for key, value in (
            ("confirm", "reject"),
            ("head", "0" * 64),
            ("reference", "other"),
            ("reviewer", "other"),
        ):
            with pytest.raises(Stopped):
                record(reviewer, draft, **(arguments | {key: value}))
        assert reviewer.get("review", issue) == view
        owner.post(
            issue,
            view["revision"],
            "cost",
            {
                "run": view["run"],
                "directCents": 0,
                "humanMinutes": 4,
            },
        )
        with pytest.raises(Stopped):
            record(reviewer, draft, **arguments)
        fresh = reviewer.get("review", issue)
        updated = identity(fresh) | {"action": "accept", "reference": "decision-1"}
        action = record(reviewer, updated, **(arguments | {"head": fresh["digest"]}))
        accepted = reviewer.get("review", issue)
        assert action["digest"] == accepted["digest"]
        assert accepted["status"] == "accepted"
        assert "Reopen this issue" in sheet(accepted)
        with pytest.raises(Stopped):
            record(reviewer, updated, **(arguments | {"head": fresh["digest"]}))
        reopening = identity(accepted) | {"action": "reopen", "reference": "revise"}
        record(
            reviewer,
            reopening,
            accepted["digest"],
            "reopen",
            "review-1",
            reference="revise",
        )
        latest = reviewer.get("review", issue)
        assert latest["status"] == "reopened" and "data-review" not in sheet(latest)
        assert f.site.observed_requests == 2
