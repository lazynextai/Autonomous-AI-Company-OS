"""Exercise the shipped company embed with controlled responses and no live messages."""
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from verification.benchmark import AXE
from verification.browser import launch


def check(browser, script):
    with browser.new_context(viewport={"width": 320, "height": 820}, service_workers="block") as context:
        page = context.new_page()
        page.set_default_timeout(5000)
        errors, sent = [], []
        page.on("pageerror", lambda e: errors.append(e.name))
        health = [200, 500]
        replies = [200, 503]

        def fixture(route):
            request = route.request
            path = urlsplit(request.url).path
            headers = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type"}
            if request.method == "OPTIONS":
                return route.fulfill(status=204, headers=headers)
            if request.method == "GET" and path == "/api/v1/health":
                return route.fulfill(status=health.pop(0), headers=headers,
                                     json={"ok": True, "service": "lazynext-api"})
            if request.method == "POST" and path == "/api/v1/widget/chat":
                sent.append(request.post_data_json)
                return route.fulfill(status=replies.pop(0), headers=headers, json={"reply": "Open <sample>."})
            errors.append("Unexpected request")
            route.abort()

        context.route("**/*", fixture)
        page.set_content("""<!doctype html><html lang="en"><title>Embed test</title>
            <main><h1>Example</h1><div data-lazynext="status"></div>
            <div data-lazynext="chat"></div></main></html>""")
        page.add_script_tag(content=script)
        page.get_by_text("API health check passed", exact=True).wait_for()
        page.evaluate("""() => {
            const host = document.createElement('div');
            host.dataset.lazynext = 'status';
            document.querySelector('main').append(host);
        }""")
        page.add_script_tag(content=script)
        page.get_by_text("API health unconfirmed", exact=True).wait_for()
        assert page.locator("[data-lz-card]").count() == 3
        field = page.get_by_label("Question for Lazynext")
        field.fill("What does <example> mean?")
        field.press("Enter")
        log = page.get_by_role("log")
        log.get_by_text("Open <sample>.", exact=False).wait_for()
        assert "What does <example> mean?" in log.inner_text()
        assert log.locator("example, sample").count() == 0
        field.fill("Another question")
        page.get_by_role("button", name="Send", exact=True).click()
        log.get_by_text("No reply received.", exact=False).wait_for()
        assert sent == [{"text": "What does <example> mean?"}, {"text": "Another question"}]
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        page.add_script_tag(path=str(AXE))
        issues = page.evaluate("async () => (await axe.run(document)).violations.map(v => v.id)")
        assert not (issues or errors), (issues, errors)


if __name__ == "__main__":
    js = """
        import {loadModule} from "./test/helpers/lift.mjs";
        const {WIDGET_JS} = loadModule("widget.ts", {}, ["WIDGET_JS"]);
        process.stdout.write(WIDGET_JS);
    """
    code = subprocess.check_output(["node", "--input-type=module", "-e", js], text=True, timeout=20,
                                   cwd=Path(__file__).resolve().parents[1] / "worker")
    with sync_playwright() as pw:
        browser = launch(pw)
        try:
            check(browser, code)
        finally:
            browser.close()
    print("Company embeds passed local health, chat, duplicate mount, keyboard and accessibility checks.")
