"""Exercise the installed copy checker in Chromium, including the optional design engine."""
from __future__ import annotations

import json
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from verification.browser import launch

PRODUCT = Path(__file__).resolve().parents[1] / "ai-slop-checker"


class ShellServer(ThreadingHTTPServer):
    # Installation fetches the whole shell in a burst, including the engines.
    request_queue_size = 32


class StaticShell(SimpleHTTPRequestHandler):
    """Expose just the public static directories on a temporary loopback port."""

    def translate_path(self, path: str) -> str:
        rel = urlsplit(path).path.lstrip("/") or "index.html"
        folder = PRODUCT if rel.startswith(("assets/", "data/", "src/")) else PRODUCT / "web"
        file = (folder / rel).resolve()
        if ".." in Path(rel).parts or not file.is_relative_to(folder) or not file.is_file():
            return str(PRODUCT / ".missing")
        return str(file)

    def log_message(self, format, *args):
        pass


def check_sections(page, width: int) -> None:
    """A section link must reveal the heading, even if the header wraps."""
    page.set_viewport_size({"width": width, "height": 750})
    nav = page.get_by_role("navigation", name="Page sections")
    for target in ("checker", "about", "attribution", "team-review"):
        link = nav.locator(f'a[href="#{target}"]')
        assert link.is_visible(), (width, target)
        assert link.evaluate("el => el.getBoundingClientRect().height >= 44")
        link.focus()
        page.keyboard.press("Enter")
        page.wait_for_function("key => location.hash === '#' + key", arg=target)
        heading = page.locator(f"#{target} h2").first
        assert heading.evaluate("""el => {
            const box = el.getBoundingClientRect();
            const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            return box.top >= 0 && box.bottom <= innerHeight && el.contains(hit);
        }"""), (width, target, "covered heading")
    page.keyboard.press("Tab")
    assert page.locator("#claim-base").evaluate("el => el === document.activeElement")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")


def check(browser, base: str) -> None:
    errors = []
    with browser.new_context(viewport={"width": 390, "height": 900}, reduced_motion="reduce") as context:
        page = context.new_page()
        page.set_default_timeout(10000)
        page.on("pageerror", lambda error: errors.append(error.name))
        page.goto(base)
        page.wait_for_function(
            "navigator.serviceWorker.controller?.state === 'activated'", timeout=25000
        )
        context.set_offline(True)
        for path in ("", "index.html?from=bookmark"):
            response = page.goto(base + path)
            assert response and response.ok and response.from_service_worker
            page.locator("#btn-sample").click()
            page.locator("#btn-scan").click()
            page.locator("#results").wait_for()
            assert int(page.locator("#score-value").inner_text()) > 0
            drafts = page.locator("#team-review")
            drafts.get_by_role("button", name="Compare drafts locally").click()
            assert "0 in the proposed copy" in drafts.locator("#claim-summary").inner_text()
            snapshot = {"viewport": {"width": 1280, "height": 800},
                        "elements": [{"tag": "p", "text": "Example", "style": {"fontSizePx": 16}}]}
            page.locator("#snapshot-input").fill(json.dumps(snapshot))
            page.locator("#btn-snapshot-scan").click()
            page.locator("#snapshot-summary").wait_for()
            assert page.locator("#snapshot-summary").inner_text().strip()
        for width in (320, 390, 820, 1280, 1440):
            check_sections(page, width)
        assert not errors, errors


if __name__ == "__main__":
    with ShellServer(("127.0.0.1", 0), StaticShell) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as pw:
                browser = launch(pw)
                try:
                    check(browser, f"http://127.0.0.1:{server.server_port}/")
                finally:
                    browser.close()
        finally:
            server.shutdown()
            thread.join(timeout=5)
    print("Offline checks passed for both entry points, text scans, drafts, design review and keyboard navigation at five widths.")
