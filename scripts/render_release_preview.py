"""Rebuild the large link preview from the site's local brand and report example.

From the repository root, run PYTHONPATH=. .venv/bin/python scripts/render_release_preview.py
with the same browser used to check the marketing pages. No internet or service login is needed.
"""

from pathlib import Path

from playwright.sync_api import sync_playwright

from verification.browser import launch


def render():
    root = Path(__file__).resolve().parents[1] / "marketing"
    template = root / "src/release-preview.html"
    logo = root / "public/favicon.svg"
    public = root / "public"
    with sync_playwright() as driver:
        browser = launch(driver)
        try:
            page = browser.new_page(
                viewport={"width": 1200, "height": 630},
                device_scale_factor=1,
                service_workers="block",
                offline=True,
            )
            page.route(
                "**/*",
                lambda route: route.continue_()
                if route.request.url in {template.as_uri(), logo.as_uri()}
                else route.abort(),
            )
            page.goto(template.as_uri())
            page.evaluate("document.fonts.ready")
            if not page.evaluate("""() =>
                document.images.length === 1 && document.images[0].naturalWidth > 0 &&
                document.documentElement.scrollWidth === 1200 &&
                document.documentElement.scrollHeight === 630 &&
                [...document.querySelectorAll('h1, strong, footer, div')].every(el =>
                    el.scrollWidth <= el.clientWidth + 1)"""):
                raise ValueError("Check the brand icon, fonts and template before exporting.")
            data = page.screenshot(type="png", animations="disabled")
            # Keep old social URLs useful without reviving a retired offer.
            for name in ("signup-review.png", "og.png"):
                (public / name).write_bytes(data)
            alternate = page.screenshot(
                type="png", animations="disabled",
                clip={"x": 0, "y": 1, "width": 1200, "height": 628},
            )
            (public / "ad.png").write_bytes(alternate)
        finally:
            browser.close()


if __name__ == "__main__":
    render()
