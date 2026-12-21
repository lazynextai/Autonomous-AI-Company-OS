"""Regression checks for the founder review. Local HTML and invented addresses only."""

import copy
import json

import pytest
from playwright.sync_api import sync_playwright

from verification import DISPLAY_WIDTHS, PILOT_RECEIPT_POLICY, RUNNER_VERSION, STABLE_MS
from verification.browser import launch, run_browser, visibility_issue
from verification.fixtures import fixture, page_html
from verification.frontend import inspect_copy
from verification.receipts import observe
from verification.report import ORDER, browser_summary, decision, verify
from verification.reviewer import options, record, sheet
from verification.transport import Stopped, checksum


@pytest.fixture(scope="module")
def chrome():
    with sync_playwright() as api:
        browser = launch(api)
        try:
            yield browser
        finally:
            browser.close()


@pytest.mark.parametrize("style,expected", [
    ("color:#767676", None), ("color:#777", "low_contrast"),
    ("color:#777;font-size:24px", None), ("color:#777;font-size:19px;font-weight:700", None),
    ("color:#777;font-size:18px;font-weight:700", "low_contrast"),
    ("color:rgba(0,0,0,.2)", "low_contrast"), ("color:transparent", "low_contrast"),
    ("background:rgba(0,0,0,.9);color:white", None),
    ("color:black;-webkit-text-fill-color:white", "low_contrast"),
    ("color:white;background-image:linear-gradient(black,blue)", "contrast_unknown"),
    ("filter:blur(1px)", "contrast_unknown"), ("opacity:.6", "contrast_unknown"),
    ("text-shadow:black 0px 2px", "contrast_unknown"), ("opacity:0", "hidden_control"),
    ("font-size:0", "hidden_control"),
])
def test_solid_colour_boundary_and_uncertain_paint(chrome, style, expected):
    page = chrome.new_page()
    try:
        page.set_content(f'<button style="background:white;color:black;font:16px sans-serif"><span style="{style}">Go</span></button>')
        assert visibility_issue(page.locator("button"), expected="Go") == expected
    finally:
        page.close()


def test_offline_copy_reports_extra_layout_without_scripts_or_submission(chrome):
    doc = inspect_copy(chrome, page_html("thin_contact"), "newsletter", "Email", "Subscribe")
    assert doc["delivery"] == "unknown" and doc["submission"] == "never attempted"
    assert [r["width"] for r in doc["additional_samples"]] == list(DISPLAY_WIDTHS)
    assert all(r["keyboard"] == "controls_reachable" for r in doc["states"])
    assert doc["additional_samples"][1]["keyboard"] != "controls_reachable"
    doc = inspect_copy(chrome, page_html("consent_field"), "newsletter", "Email", "Subscribe")
    assert all(x["keyboard"] == "unsupported_form" for x in doc["states"])


@pytest.mark.parametrize("scenario,signal,decision_state,submissions,width", [
    ("button_colour", "low_contrast", "blocked", 0, None),
    ("label_colour", "low_contrast", "blocked", 0, None),
    ("confirmation_colour", "low_contrast", "blocked", 2, None),
    ("input_colour", "low_contrast", "blocked", 0, None),
    ("confirmation_delay", "confirmation_changed", "blocked", 2, None),
    ("temporary_error", "confirmation_changed", "blocked", 2, None),
    ("alert_conflict", "confirmation_changed", "blocked", 2, None),
    ("thin_contact", "layout_review", "unknown", 0, 768),
    ("small_phone", "layout_review", "unknown", 0, 340),
    ("desktop_menu", "layout_review", "unknown", 0, 1440),
    ("consent_field", "unsupported_form", "unknown", 0, None),
    ("complex_button", "contrast_unknown", "unknown", 0, None),
])
def test_replay(chrome, scenario, signal, decision_state, submissions, width):
    with fixture(scenario) as f:
        issue = "display"
        f.propose(issue)
        f.approve(issue, 1)
        result = run_browser(f.client("browser"), issue, f.preview, chrome)
        assert result["browser"] == [signal, signal]
        observe(f.client("receiver"), issue, f.inbox, f.site.sink_key, "qa-list")
        view = f.client("reviewer").get("review", issue)
        assert view["status"] == decision_state
        assert not options(view)
        assert f.site.observed_requests == submissions
        assert all(c.get("reviewWidth") == width for c in view["checks"])
        if width:
            assert f"{width} px (display only)" in sheet(view)


def test_visual_confirmation_is_bound_to_the_release_and_private_review(chrome, tmp_path):
    with fixture("nested_button") as f:
        issue = "current"
        f.propose(issue)
        f.approve(issue, 1)
        run_browser(f.client("browser"), issue, f.preview, chrome)
        observe(f.client("receiver"), issue, f.inbox, f.site.sink_key, "qa-list")
        current = f.client("reviewer").get("review", issue)
        assert current["status"] == "verified"
        assert current["tool"]["runner"] == RUNNER_VERSION
        assert f.site.observed_requests == 2
        for p in current["probes"]:
            assert p["browser"]["stableMs"] == STABLE_MS
            assert p["browser"]["displayWidths"] == list(DISPLAY_WIDTHS)
            assert "2.5 s" in browser_summary(p["browser"])
        audit = f.client("operator").get("export", issue)
        verify(audit)
        for key, value in [("stableMs", 1000), ("displayWidths", [390, 1280]), ("elapsedMs", 100)]:
            changed = copy.deepcopy(audit)
            event = changed["events"][-1]
            ticket = json.loads(event["snapshot"])
            ticket["run"]["probes"][0]["browser"][key] = value
            event["snapshot"] = json.dumps(ticket)
            event["digest"] = changed["head"] = checksum([event[k] for k in ORDER])
            with pytest.raises(Stopped):
                verify(changed)

    # No pilot endpoint. Test the private form and reviewer client in memory.
    current["scope"] = current["scope"] | {"mode": "pilot", "origin": "https://test.invalid"}
    # Retagging a practice report as a pilot must fail. The reviewer also
    # needs an explicit match for each width on the current reading.
    with pytest.raises(Stopped, match="current observation"):
        options(current)
    current["receiptPolicy"] = PILOT_RECEIPT_POLICY
    for p in current["probes"]:
        for missing in (None, "different", "unverified"):
            p["receipt"]["mapping"] = missing
            with pytest.raises(Stopped, match="observations"):
                options(current)
        p["receipt"]["mapping"] = "matched"
    page_file = tmp_path / "review.html"
    page_file.write_text(sheet(current))
    page = chrome.new_page(viewport={"width": 360, "height": 820})
    try:
        page.route("**/*", lambda r: r.continue_() if r.request.url == page_file.as_uri() else r.abort())
        page.goto(page_file.as_uri())
        page.locator('[value="accept"]').check()
        page.locator("#reference").fill("seen")
        page.locator("#save").click()
        assert "visible form" in page.locator("#result").inner_text()
        page.locator("#visual").check()
        with page.expect_download(timeout=2500) as download:
            page.locator("#save").click()
        draft = json.loads(download.value.path().read_text())
        assert draft["visualReview"] is True
    finally:
        page.close()

    class OfflineReviewer:
        mode = "pilot"
        space = current["scope"]["space"]

        def get(self, resource, target):
            assert (resource, target) == ("review", issue)
            return current

        def post(self, target, revision, action, data):
            assert target == issue and revision == current["revision"] and action == "accept"
            return data

    client = OfflineReviewer()
    args = dict(head=current["digest"], confirm="accept", reviewer=current["scope"]["reviewer"], reference="seen")
    assert record(client, draft, **args)["visualReview"] is True
    for invalid in [False, 1, None]:
        with pytest.raises(Stopped):
            record(client, draft | {"visualReview": invalid}, **args)
    with pytest.raises(Stopped):
        decision(client, issue, "accept", run=current["run"], revision=current["revision"],
                 reviewer=current["scope"]["reviewer"], reference="seen")
    old = current | {"tool": {"runner": "1.1.0"}}
    with pytest.raises(Stopped):
        options(old)
