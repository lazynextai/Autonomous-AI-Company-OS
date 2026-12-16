"""Read only synthetic release handovers from a local two-release demo."""

from __future__ import annotations

import argparse
from pathlib import Path

from playwright.sync_api import sync_playwright

from verification.benchmark import AXE
from verification.browser import launch


def check(folder: Path, images: Path | None = None):
    errors = []
    attempts = []
    completed = 0

    def local(route):
        if route.request.method == "GET" and route.request.url.startswith("file:"):
            return route.continue_()
        attempts.append(route.request.method)
        route.abort()

    if images:
        images.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = launch(pw)
        for width in (320, 390, 1280):
            page = browser.new_page(
                viewport={"width": width, "height": 920}, service_workers="block"
            )
            page.on("pageerror", lambda e: errors.append(e.name))
            page.route("**/*", local)
            for version in ("build-101", "build-102"):
                directory = folder / version
                for item in ("check-1", "check-2", "check-3", "summary/Review"):
                    page.goto((directory / (item + ".html")).resolve().as_uri())
                    body = page.locator("main").inner_text()
                    assert "synthetic" in body.lower() and "127.0.0.1" not in body
                    if item == "summary/Review":
                        assert (
                            "2 of 3" if version == "build-101" else "3 of 3"
                        ) in body
                        if version == "build-101":
                            assert (
                                "No matching test record arrived"
                                in page.locator(".tint").inner_text()
                            )
                        if images:
                            page.screenshot(path=images / f"{version}-{width}.png")
                    assert page.evaluate(
                        "document.documentElement.scrollWidth<=window.innerWidth+1"
                    )
                    page.evaluate(AXE.read_text() + "\n;void 0;")
                    issues = page.evaluate("""async () => (await axe.run(document)).violations.map(
                           x=>[x.id,x.nodes.map(n=>n.target).slice(0,3)])""")
                    if issues:
                        errors.append((width, version, item, issues))
                    completed += 1
            page.context.close()
        browser.close()
    assert not errors and not attempts, (errors, attempts)
    print(
        f"{completed} release and ticket report views passed with no external requests."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--images", type=Path)
    args = parser.parse_args()
    check(args.folder, args.images)
