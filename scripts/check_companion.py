"""Offline Chromium regression of the Accessibility Checker sibling with mocked storage."""
from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from verification.benchmark import AXE
from verification.browser import launch


def check_drafts(browser, images):
    base = Path(__file__).resolve().parents[1] / "ai-slop-checker"
    for width in (320, 1280):
        page = browser.new_page(viewport={"width": width, "height": 860}, service_workers="block")
        page.set_default_timeout(5000)
        unexpected = []
        errors = []
        page.on("pageerror", lambda e, errors=errors: errors.append(e.name))

        def local(route, _request=None, *, unexpected=unexpected):
            request = route.request
            if request.url.startswith('file:') and request.method == 'GET':
                return route.continue_()
            if request.url.endswith("/health") and request.method == 'GET':
                return route.fulfill(status=404)
            unexpected.append(request.method)
            return route.abort()

        page.route("**/*",local)
        page.goto((base / "web/index.html").as_uri())
        page.locator("#tab-text").focus()
        for key, name in [
            ("ArrowRight", "url"), ("ArrowRight", "folder"), ("End", "review"),
            ("ArrowRight", "text"), ("ArrowLeft", "review"), ("Home", "text"),
        ]:
            page.keyboard.press(key)
            tab = page.locator("#tab-" + name)
            assert tab.evaluate("el => el === document.activeElement")
            assert tab.get_attribute("aria-selected") == "true" and page.locator("#pane-" + name).is_visible()
            assert page.locator('[role="tab"][tabindex="0"]').count() == 1
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), (width, name)
        assert page.locator("main #design-reviews").count() == 1
        block = page.locator("#team-review")
        button = block.get_by_role("button",name="Compare drafts locally")
        button.click()
        assert "0 in the proposed copy" in block.locator("#claim-summary").inner_text()
        assert block.locator("li").count() == 2
        if images:
            block.screenshot(path=images / f"claim-review-{width}.png")
        block.locator("#claim-proposed").fill("Fully compliant. Always online.")
        assert "refresh" in block.locator("#claim-summary").inner_text()
        assert block.locator("li").count() == 0
        button.focus()
        page.keyboard.press("Enter")
        assert "2 additional matches" in block.locator("#claim-summary").inner_text()
        assert block.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
        page.evaluate(AXE.read_text() + "\n;void 0;")
        issues = page.evaluate("""async () => (await axe.run(document)).violations.map(
                    v => [v.id,v.nodes.map(n => n.target)])""")
        assert not (issues or errors or unexpected), (issues, errors, unexpected)
        page.context.close()
    print("Local draft comparison passed at 320 and 1280 px without transmitting text.")


def check(root: Path, images: Path | None):
    if images:
        images.mkdir(exist_ok=True, parents=True)
    cases = json.loads(subprocess.run(["node", "scripts/preview-cases.mjs"], cwd=root, check=True,
                                     capture_output=True, text=True, timeout=15).stdout)
    prefix = "https://checker.lazynext.com"
    blocked = []
    warnings = []
    with sync_playwright() as pw:
        browser = launch(pw)
        check_drafts(browser, images)
        for width in (320, 390, 1280):
            page = browser.new_page(viewport={"width": width, "height": 860}, service_workers="block")
            page.set_default_timeout(3000)
            page.on("pageerror", lambda err: warnings.append(err.name))
            requests = []

            def respond(route, _request=None, *, requests=requests):
                req = route.request
                path = urlsplit(req.url).path
                if not req.url.startswith(prefix + "/") or path not in cases:
                    blocked.append(path)
                    return route.abort()
                if path == "/scan":
                    assert req.method == "POST"
                    requests.append(req.post_data_json)
                    if len(requests) > 1:
                        path = "/limited"
                return route.fulfill(**cases[path])

            def audit(page=page, width=width):
                assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
                # Execute the locally pinned test engine in the page, including
                # on the script-free report where the actual CSP blocks all scripts.
                page.evaluate(AXE.read_text() + "\n;void 0;")
                issues = page.evaluate("""async () => (await axe.run(document)).violations.map(
                      x=>[x.id,x.nodes.map(n=>n.target).slice(0,3)])""")
                if issues:
                    warnings.append((width, page.url.split("/")[-1], issues))

            page.route("**/*", respond)
            for flag in ("upgraded", "billing_demo"):
                page.goto(prefix + "/?" + flag + "=1")
                assert "Billing demo" in page.locator("#status").inner_text()
            page.get_by_label("Public page URL").fill("https://example.org/")
            page.keyboard.press("Enter")
            page.locator("#out").get_by_text("Suggested fix", exact=False).first.wait_for()
            assert "Rendered" in page.locator("#status").inner_text()
            assert requests == [{"url":"https://example.org/","email_report":False,"viewport":"mobile"}]
            assert "Ruleset" in page.locator("#out").inner_text()
            assert "Automated observation" in page.locator("#out").inner_text()
            assert "Manual review" in page.locator("#out").inner_text()
            assert len(page.get_by_role("link", name="Open report").all()) == 2
            link = page.locator("#status a").get_attribute("href")
            if images and width in (390, 1280):
                page.screenshot(path=images / f"checker-{width}.png", full_page=True)
            page.locator("summary").click()
            audit()
            page.get_by_role("button", name="Clear local history").click()
            assert page.evaluate("localStorage.getItem('a11y:history')") is None
            page.get_by_role("checkbox", name="Crawl").check()
            assert page.locator("#viewport").is_disabled()
            page.locator("#go").click()
            page.get_by_text("Daily URL scan limit", exact=False).wait_for()
            assert requests[-1].get("site")
            assert not page.get_by_text("trial", exact=False).count()
            page.goto(link)
            assert "Automated observation" in page.locator("main").inner_text()
            assert page.get_by_role("link",name="CSV with evidence type").count()==1
            assert "Conformance remains undetermined" in page.locator("main").inner_text()
            fit = page.locator('a[href="https://lazynext.com/pilot"]')
            assert fit.count() == 1 and fit.get_attribute("rel") == "noreferrer"
            assert fit.inner_text().strip()
            if "handover#address-check" in (root / "index.html").read_text():
                assert fit.inner_text().strip() == "Check fit privately"
                exercise = page.get_by_role("link", name="Try an address mix-up")
                assert exercise.get_attribute("href") == "https://lazynext.com/handover#address-check"
                assert exercise.get_attribute("rel") == "noreferrer"
            if images and width in (390, 1280):
                page.screenshot(path=images / f"report-{width}.png", full_page=True)
            audit()
            page.context.close()
        browser.close()
    assert not blocked, blocked
    assert not warnings, warnings
    print("Checker and report passed at 320, 390 and 1280 px. Scan, limits, local history, 6 axe checks and no third-party requests.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checker", type=Path, default=Path("products/accessibility-checker"))
    parser.add_argument("--images", type=Path)
    args = parser.parse_args()
    check(args.checker, args.images)
