"""Exercise the marketing assets with no network, customer or provider access."""
from __future__ import annotations

import argparse
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from verification.benchmark import AXE, ROOT
from verification.browser import launch

PUBLIC = ROOT / "marketing/public"
ORIGIN = "https://lazynext.com"
CSP = next(line.split(": ",1)[1] for line in (PUBLIC / "_headers").read_text().splitlines()
           if "Content-Security-Policy:" in line)
PAGES = ("", "sample", "pilot", "pricing", "docs", "benchmark", "legal", "privacy", "terms")


def check(images: Path | None = None):
    if images:
        images.mkdir(exist_ok=True, parents=True)
    failures = []
    with sync_playwright() as pw:
        browser = launch(pw)
        for width, theme in ((1440, "light"), (390, "dark"), (320, "light"), (820, "light")):
            context = browser.new_context(
                viewport={"width": width, "height": 1000}, color_scheme=theme, service_workers="block",
            )
            page = context.new_page()
            page.set_default_timeout(5000)
            page.on("pageerror", lambda error: failures.append(error.name))
            calls = []

            def respond(route, _request=None, *, calls=calls):
                request = route.request
                url = urlsplit(request.url)
                if url.hostname == "lazynext.com" and request.method == "GET":
                    target = PUBLIC / (url.path.lstrip("/") or "index")
                    if not target.suffix:
                        target = target.with_suffix(".html")
                    if target.resolve().is_relative_to(PUBLIC) and target.is_file():
                        return route.fulfill(path=target, headers={"Content-Security-Policy": CSP})
                calls.append(request.method)
                route.abort()

            context.route("**/*", respond)
            for path in PAGES:
                page.goto(ORIGIN + "/" + path)
                assert page.locator("main h1").count() == 1
                small = page.locator("header a, footer nav a, .bottom a, a.more, a.button, summary").evaluate_all(
                    """items => items.filter(el => {
                        const box = el.getBoundingClientRect();
                        return el.getClientRects().length && (box.width < 44 || box.height < 44);
                    }).map(el => el.textContent.trim())"""
                )
                if small:
                    failures.append((width, path, "small targets", small))
                if images and width in [390,1440] and path in ["","sample","pilot","benchmark"]:
                    page.screenshot(path=images / f"{path or 'home'}-{width}.png", full_page=True)
                    if path == "":
                        page.screenshot(path=images / f"headline-{width}.png")
                page.keyboard.press("Tab")
                assert page.locator(".skip").evaluate("(el) => el === document.activeElement")
                page.keyboard.press("Enter")
                assert page.locator("main").evaluate("(el) => el === document.activeElement")
                if page.evaluate("document.documentElement.scrollWidth>window.innerWidth+1"):
                    failures.append((width, path, "overflow"))
                if path in {"", "sample"}:
                    assert page.locator("#result").inner_text() == "Blocked"
                    page.get_by_role("button", name="Retest").focus()
                    page.keyboard.press("Space")
                    assert page.locator("#counts").inner_text() == "2 of 2 records received"
                    assert page.locator("#result").inner_text() == "Verified"
                    page.get_by_role("button", name="Original").click()
                    assert page.locator("#result").inner_text() == "Blocked"
                    if path == "sample":
                        detail = page.locator(".routing details")
                        assert not detail.evaluate("el=>el.open")
                        assert page.locator(".routing img").evaluate("el=>el.complete && el.naturalWidth===374")
                        detail.locator("summary").focus()
                        page.keyboard.press("Enter")
                        assert detail.evaluate("el=>el.open")
                        assert "different test list" in detail.inner_text()
                        if images and width in [390,1440]:
                            page.locator(".routing").screenshot(path=images / f"receipt-{width}.png")
                elif path == "pilot":
                    assert "0 of 4" in page.locator("#fit").inner_text()
                    boxes = page.get_by_role("checkbox")
                    assert boxes.count() == 4
                    boxes.first.focus()
                    for n in range(4):
                        page.keyboard.press("Space")
                        assert f"{n+1} of 4" in page.locator("#fit").inner_text()
                        if n < 3:
                            page.keyboard.press("Tab")
                    assert "a supervised pilot" in page.locator("#draft").input_value()
                    assert page.locator("#email").get_attribute("href").startswith("mailto:support@lazynext.com?")
                    boxes.first.uncheck()
                    assert "front-end review" in page.locator("#draft").input_value()
                # Embedded axe is test-only. No browser fetches third-party scripts.
                if width in [390,1440]:
                    page.add_script_tag(path=str(AXE))
                    results = page.evaluate("""async () => (await axe.run(document, {
                        rules: {"color-contrast-enhanced": {enabled: true}},
                    })).violations.map(
                        item => [item.id, item.nodes.map(node => node.target).slice(0,4)])""")
                    if results:
                        failures.append((width, path, results))
            assert not calls, "Unexpected server calls from a public page"
            if width == 1440:
                page.goto(ORIGIN + "/status")
                page.get_by_text("Some checks are unconfirmed", exact=True).wait_for()
                assert page.locator("[data-check].unknown").count() == 8
                assert page.locator("[data-check].ok").count() == 1
                assert "1 succeeded · 0 errors · 8 unconfirmed" in page.locator("#checked-at").inner_text()
                assert "HTTP 200" in page.locator("[data-check].ok").inner_text()
                # Exercise the same-origin readings with a partial outage.
                targets = page.locator("[data-server]").evaluate_all(
                    "items => items.map(el => el.dataset.check)"
                )
                assert len(targets) == 4
                page.route(ORIGIN + "/status/pages.json", lambda route: route.fulfill(json={
                    "checkedAt": "2026-12-16T08:12:31Z",
                    "pages": [{"url": url, "status": code} for url, code in
                              zip(targets, (200, 503, 302, None), strict=True)],
                }))
                page.reload()
                page.get_by_text("Some services need attention", exact=True).wait_for()
                assert "08:12:31 UTC" in page.locator("[data-server].ok").inner_text()
                assert "HTTP 503" in page.locator("[data-server].warn").inner_text()
                assert page.locator("[data-server].unknown").count() == 2
            context.close()
        context = browser.new_context(java_script_enabled=False, service_workers="block")
        context.route("**/*", respond)
        page = context.new_page()
        for path, needle in (("pilot", "support@lazynext.com"), ("sample","0 matches"), ("","Blocked")):
            page.goto(ORIGIN + "/" + path)
            assert needle in page.locator("main").inner_text()
            assert not page.locator(".switch, #planner").is_visible()
        context.close()
        browser.close()
    if failures:
        raise AssertionError(failures)
    print("9 pages × 4 viewports, 18 axe checks, keyboard paths, script-free fallbacks and unreadable status passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--images", type=Path)
    check(parser.parse_args().images)
