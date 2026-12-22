"""Inspect the private, synthetic founder kit with external requests blocked."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from verification.benchmark import AXE
from verification.browser import launch


def check(root, images=None):
    root = root.resolve()
    if images:
        images.mkdir(mode=0o700, parents=True, exist_ok=True)
    files = {p.relative_to(root).as_posix(): p for p in root.rglob("*") if p.is_file()}
    sums = files.pop("SHA256SUMS.txt").read_text()
    assert all(
        p.stat().st_mode & 0o077 == 0 and not p.is_symlink() for p in files.values()
    )
    assert sums == "".join(
        hashlib.sha256(p.read_bytes()).hexdigest() + "  " + k + "\n"
        for k, p in sorted(files.items())
    )
    assert json.loads(files["Practice-work.json"].read_text())["mode"] == "fixture"
    errors = []
    actions = []
    views = 0
    with sync_playwright() as api:
        browser = launch(api)
        for width in (320, 768, 1400):
            page = browser.new_page(
                viewport={"width": width, "height": 920}, service_workers="block"
            )
            page.set_default_timeout(4500)
            page.on("pageerror", lambda e: errors.append(e.name))

            def intercept(route):
                request = route.request
                if request.url.startswith("file:") and request.method == "GET":
                    return route.continue_()
                actions.append(request.method)
                return route.abort()

            page.route("**/*", intercept)
            for name, path in files.items():
                if path.suffix != ".html":
                    continue
                page.goto(path.as_uri())
                assert page.locator("h1").count() == 1
                if name == "Price.html":
                    def output(key):
                        return page.locator("#out-" + key).inner_text()

                    assert output("buyerLeft") == "-$270.00"
                    assert output("minutes") == "78 min"
                    assert output("range") == "No overlap"
                    assert output("grossMargin") == "65.89%"
                    page.locator("[data-preset=faster]").click()
                    assert output("range") == "$375.00 to $480.00"
                    assert output("monthly") == "$1,465.00"
                    page.locator("#effort").fill("0")
                    assert page.locator("#problem").is_visible()
                    assert not page.locator("#answers").is_visible()
                    page.locator("[data-preset=quiet]").click()
                    assert output("grossMargin") == "No sales base"
                    assert output("monthly") == "-$1,500.00"
                    page.locator("[data-preset=difficult]").click()
                    assert output("range") == "No overlap"
                    page.locator("[data-preset=sample]").click()
                    assert output("breakeven") == "7"
                if name == "Retry.html":
                    assert page.locator("#retry-missed").inner_text() == "2"
                    page.locator("#retry-forms").select_option("3")
                    page.locator("#retry-lab[data-ready=true]").wait_for(timeout=20000)
                    assert page.locator("#retry-missed").inner_text() == "10,800"
                    page.locator("#retry-partial").click()
                    page.locator("#retry-lab[data-ready=true]").wait_for(timeout=20000)
                    assert "4,320" in page.locator("#retry-delta").inner_text()
                    page.locator("#retry-show").click()
                    assert "Extra row" in page.locator("#retry-events").inner_text()
                    page.locator("#retry-after").click()
                    page.locator("#retry-lab[data-ready=true]").wait_for(timeout=20000)
                    assert page.locator("#retry-held").inner_text() == "0"
                    with page.expect_download() as download:
                        page.locator("#retry-save").click()
                    page.locator("#saved-file").set_input_files(download.value.path())
                    page.locator("#saved-status").filter(has_text="AABCDEF").wait_for()
                    assert page.locator("#saved-outcomes li").count() == 13
                    page.locator("#saved-clear").click()
                    assert not page.locator("#saved-outcomes li").count()
                    assert json.loads(download.value.path().read_bytes()) == {
                        "format": "lazynext-order/1", "forms": 3, "steps": "AABCDEF",
                    }
                    download.value.delete()
                if name == "Handover.html":
                    assert page.locator("[data-case]:visible").count() == 1
                    assert "2 wrong" in page.locator("#swap-answer").inner_text()
                    page.locator("#swap-match").click()
                    assert "6 matched" in page.locator("#swap-answer").inner_text()
                    page.locator("[data-saved]").first.select_option("?")
                    assert "Ask for evidence" in page.locator("#swap-answer").inner_text()
                    assert page.locator("a[href='Checks.html#addresses']").count() == 1
                if name == "Alternatives.html":
                    def value(k):
                        return page.locator("#view-" + k).inner_text()

                    assert value("room") == "Unknown"
                    page.locator("#sameScope").click()
                    assert value("alternative") == "Managed service"
                    assert value("ours") == "$570.00" and value("room") == "-$200.00"
                    assert value("ceiling") == "$250.00"
                    page.locator("#units").fill("4")
                    assert value("alternative") == "Maintained script"
                    assert value("room") == "-$300.00" and value("ceiling") == "$150.00"
                    page.locator("#ours-fee").fill("150")
                    assert "tie" in page.locator("#finding").inner_text()
                    page.locator("#ours-fee").fill("120")
                    assert value("room") == "$30.00"
                    page.locator("#ours-scope").select_option("different")
                    assert value("room") == "Unknown"
                    page.locator("#sameScope").click()
                    for option in ("monitor", "script", "current"):
                        page.locator("#" + option + "-scope").select_option("different")
                    assert "No comparable" in page.locator("#finding").inner_text()
                    page.locator("#sameScope").click()
                    for units in ("0", "2.5", ""):
                        page.locator("#units").fill(units)
                        assert value("ours") == value("room") == "Unknown"
                    page.locator("#restore").click()
                    assert value("room") == "Unknown"
                    page.locator("#sameScope").click()
                if name == "Owner-practice.html":
                    assert page.locator("#trial").is_hidden()
                    page.locator("#begin").click()
                    page.locator("#which").select_option("b")
                    page.locator("#scope").select_option("preview")
                    page.locator("button[type=submit]").click()
                    assert "matched" in page.locator("#result").inner_text()
                    assert page.locator("#decision").is_hidden()
                if name == "First-look.html":
                    assert json.loads(page.locator("#round").text_content())["answers"] is None
                    assert "silent_drop" not in path.read_text()
                    page.locator("#begin").click()
                    for i in range(12):
                        card = page.locator("[data-card]:visible")
                        assert card.locator("h2").inner_text() == f"Repair {i + 1} of 12"
                        assert card.locator("li").count() == 2
                        content = card.inner_text()
                        expected = ("unknown" if "List unavailable" in content else "verified"
                                    if content.count("Success appeared and stayed visible · 1 matching · 0 elsewhere") == 2
                                    else "blocked")
                        card.locator(f'[data-answer="{expected}"]').click()
                    with page.expect_download() as download:
                        page.locator("#save").click()
                    saved = download.value.path().read_bytes()
                    download.value.delete()
                    answers = json.loads(saved)
                    assert set(answers) == {"format", "id", "choices", "seconds"}
                    assert answers["choices"].count("unknown") == 1
                    assert answers["choices"].count("blocked") == 6
                    page.goto(files["Coordinator.html"].as_uri())
                    def grade(content):
                        page.locator("#choices").set_input_files({
                            "name": "Practice-choices.json", "mimeType": "application/json",
                            "buffer": content,
                        })
                    grade(saved)
                    page.locator("#title").filter(has_text="12 of 12").wait_for()
                    grade(saved.replace(answers["id"].encode(), b"other-round"))
                    page.locator("#feedback").filter(has_text="original choices").wait_for()
                    assert page.locator("#results").is_hidden()
                    answers["choices"] = ["verified"] * 12
                    grade(json.dumps(answers, separators=(",", ":")).encode())
                    page.locator("#numbers").filter(has_text="7 unsafe approvals").wait_for()
                    page.goto(path.as_uri())
                    page.locator("#begin").click()
                if name == "Fieldbook.html":
                    assert page.locator("#save").is_disabled()
                    config = json.loads(page.locator("#settings").text_content())
                    assert (
                        not any(config["empty"]["tables"].values())
                        and not config["empty"]["start"]
                    )
                if name == "Retry.html":
                    panel = page.locator("#overlap-lab")
                    panel.wait_for()
                    panel.locator("#overlap-kind").select_option("second")
                    assert panel.locator("#overlap-missed").inner_text() == "124 of 124"
                    panel.locator("[data-timing=repaired]").click()
                    assert panel.locator("#overlap-result").inner_text() == "Both signups match"
                if name == "History.html":
                    text = page.locator("main").inner_text()
                    for statement in ("4 of 4 test references", "2 saved records removed",
                                      "Saved decision", "No approval is active", "Practice only",
                                      "390 px · Missing", "1280 px · One matching record"):
                        assert statement.casefold() in text.casefold(), statement
                    assert "lazynext.invalid" not in text
                    page.locator("details summary").click()
                for target in page.locator("a[href]").evaluate_all(
                    "links => links.map(a => a.getAttribute('href'))"
                ):
                    url = urlsplit(target)
                    if not url.scheme and url.path:
                        assert (path.parent / url.path).resolve().relative_to(
                            root
                        ).as_posix() in files, (name, "broken link")
                    else:
                        assert not url.scheme or url.scheme == "https"
                assert page.evaluate(
                    "document.documentElement.scrollWidth<=window.innerWidth+1"
                ), (name, width)
                page.evaluate(AXE.read_text() + "\n;void 0;")
                issues = page.evaluate("""async () => (await axe.run(document)).violations.map(v =>
                 [v.id,v.nodes.slice(0,2).map(n=>n.target)])""")
                if issues:
                    errors.append((name, width, issues))
                if images and name in {
                    "Start.html",
                    "Decisions.html",
                    "Monthly.html",
                    "Observer.html",
                    "Owner-practice.html",
                    "Price.html",
                    "Retry.html",
                    "Checks.html",
                    "Safety.html",
                    "Alternatives.html",
                }:
                    page.screenshot(path=images / f"{path.stem}-{width}.png")
                views += 1
            page.context.close()
        browser.close()
    assert not errors and not actions, (errors, actions)
    print(
        f"PASS · {len(files)} private files, {views} views, working links and offline practice. No network requests."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--images", type=Path)
    args = parser.parse_args()
    check(args.directory, args.images)
