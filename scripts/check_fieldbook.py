"""Exercise the local editor and its report without network access or actual observations."""

from __future__ import annotations

import argparse
import csv
import json
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from verification.benchmark import AXE
from verification.browser import launch
from verification.study.analysis import analyze
from verification.study.fieldbook import PUBLIC, fieldbook, report
from verification.study.schema import empty, parse, read


def list_sample(path: Path):
    with path.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=PUBLIC)
        w.writeheader()
        for i in range(18):
            w.writerow(
                dict(
                    zip(
                        PUBLIC,
                        (
                            f"A{i:03d}",
                            f"Fixture {i}",
                            "care" if i < 10 else "receipt",
                            "Unknown",
                            "Unknown",
                            "Care and review </script><script>document.documentElement.id='unsafe'</script>",
                            "https://example.invalid/service",
                            "2026-12-16",
                            "What was tested?",
                        ),
                        strict=True,
                    )
                )
            )


def check(images: Path | None, candidates: Path | None):
    if images:
        images.mkdir(parents=True, exist_ok=True)
    errors = []
    blocked = []
    with TemporaryDirectory() as temp, sync_playwright() as pw:
        root = Path(temp)
        if candidates is None:
            candidates = root / "sample.csv"
            list_sample(candidates)
        study = empty("2026-12-17", exercise=True)
        form = root / "editor.html"
        form.write_text(fieldbook(study, candidates))
        blank = root / "blank.html"
        blank.write_text(fieldbook(study))
        unstarted = root / "unstarted.html"
        unstarted.write_text(fieldbook(study, candidates, unstarted=True))
        decision = root / "decision.html"
        calculator = (
            Path(__file__).resolve().parents[1] / "verification/study/economics.html"
        )
        decision.write_text(report(analyze(study, date(2026, 12, 17))))
        browser = launch(pw)
        checks = []

        for width in (320, 768, 1400):
            page = browser.new_page(
                viewport={"width": width, "height": 870}, service_workers="block"
            )
            page.set_default_timeout(4500)
            page.on("pageerror", lambda e: errors.append(e.name))

            def local(route):
                if (
                    route.request.url.startswith("file:")
                    and route.request.method == "GET"
                ):
                    return route.continue_()
                blocked.append(route.request.method)
                return route.abort()

            page.route("**/*", local)

            def audit(title, page=page, width=width):
                assert page.evaluate(
                    "document.documentElement.scrollWidth<=window.innerWidth+1"
                ), (width, title)
                assert page.evaluate("!document.documentElement.id")
                page.evaluate(AXE.read_text() + "\n;void 0;")
                issues = page.evaluate("""async () => (await axe.run(document)).violations.map(
                      x=>[x.id,x.nodes.map(n=>n.target).slice(0,3)])""")
                if issues:
                    errors.append([title, width, issues])
                if images:
                    page.screenshot(path=images / f"{title}-{width}.png")
                checks.append((title, width))

            page.goto(unstarted.as_uri())
            audit("not-started")
            assert page.locator("#save").is_disabled()
            page.locator("article button").first.click()
            assert page.locator("#startDay").evaluate("e=>e===document.activeElement")
            page.locator("#startDay").fill("2999-12-31")
            page.locator("#startStudy").click()
            assert page.locator("#save").is_disabled()
            page.locator("#startDay").fill("2024-02-01")
            page.locator("#startStudy").click()
            assert page.locator("time[data-day='30']").inner_text() == "2024-03-01"
            with page.expect_download() as started:
                page.locator("#save").click()
            saved = root / f"started-{width}.json"
            started.value.save_as(saved)
            assert read(saved)["start"] == "2024-02-01"
            page.reload()
            page.locator("#source").set_input_files(saved)
            page.locator("#startBox").wait_for(state="hidden")
            assert page.locator("time[data-day='30']").inner_text() == "2024-03-01"
            page.goto(form.as_uri())
            assert page.locator("article").count() == 8
            audit("research")
            page.locator("#next").click()
            assert page.locator("#count").inner_text().startswith("9")
            page.locator("#prev").click()
            page.locator("#signal").select_option("receipt")
            assert page.locator("article").count() > 0
            page.get_by_label("Find a candidate").fill("A001")
            page.locator("#signal").select_option("")
            assert page.locator("article").count() == 1
            page.locator("article button").focus()
            page.keyboard.press("Enter")
            page.locator("dialog[open]").wait_for()
            assert page.locator("[name=agency]").input_value() == "A001"
            assert not page.locator("[name=qualified]").input_value()
            audit("editor")
            page.locator("[name=contact_state]").select_option("declined")
            page.locator("[name=qualified]").select_option("unknown")
            page.locator("[name=private_note_ref]").fill("no@domain.invalid")
            page.locator("form button[type=submit]").click()
            assert "Check" in page.locator("#error").inner_text()
            page.locator("[name=private_note_ref]").fill("")
            page.locator("form button[type=submit]").click()
            assert "declined" in page.locator("article").inner_text()
            page.locator("#add").click()
            page.locator("[name=agency]").fill("a001")
            page.locator("[name=contact_state]").select_option("scheduled")
            page.locator("[name=qualified]").select_option("yes")
            page.locator("form button[type=submit]").click()
            assert "already exists" in page.locator("#error").inner_text()
            page.once("dialog", lambda d: d.accept())
            page.keyboard.press("Escape")
            with page.expect_download() as download:
                page.locator("#save").click()
            file = root / f"local-{width}.json"
            download.value.save_as(file)
            reopened = read(file)
            assert parse(reopened)["interviews"][0]["contact_state"] == "declined"
            assert not analyze(reopened, date(2026, 12, 17))["discovery"]["gate"]
            assert len(reopened["tables"]["interviews"]) == 1
            page.goto(blank.as_uri())
            assert not page.locator("article").count()
            assert page.locator("#nav button").count() == 10
            page.locator("#source").set_input_files(file)
            page.locator("article").wait_for()
            audit("records")
            for bad in [
                dict(reopened, purpose="field"),
                dict(reopened, extra="invalid"),
            ]:
                page.locator("#source").set_input_files(
                    {
                        "name": "bad.json",
                        "mimeType": "application/json",
                        "buffer": json.dumps(bad).encode(),
                    }
                )
                page.locator("#message.bad").wait_for()
                assert "declined" in page.locator("article").inner_text()
            page.locator("article button").click()
            page.once("dialog", lambda d: d.accept())
            page.locator("#discard").click()
            assert page.locator("article").count() == 0
            with page.expect_download() as download:
                page.locator("#save").click()
            download.value.save_as(root / f"cleared-{width}.json")
            assert read(root / f"cleared-{width}.json") == study
            page.goto(decision.as_uri())
            assert "Training example" in page.locator("h1").inner_text()
            audit("report")
            page.goto(calculator.as_uri())
            audit("economics")

            def value(key, page=page):
                return page.locator("#" + key).inner_text()

            assert value("buyerResult") == "-$270.00" and "118.5" in value("budget")
            assert value("ourResult") == "$296.50" and value("arr") == "$5,094,960"
            assert value("buyers") == "55,742" and value("yr1") == "$216,942"
            assert "386,218" in value("stay") and "113.33" in value("capacityResult")
            page.locator("#leaving").fill("0")
            assert value("yr1") == "$233,220"
            page.locator("#leaving").fill("5")
            assert value("yr1") == "$195,357"
            page.locator("#small").click()
            assert value("buyerResult") == "$181.00" and "68.67" in value("budget")
            page.locator("#large").click()
            assert value("buyerResult") == "$221.00"
            page.locator("#fee").fill("")
            assert page.locator("#unit").is_hidden()
            assert "Hold" in value("limitDecision")
            for field, number in {
                "hoursCap": "10",
                "cashCap": "75",
                "hoursUsed": "3",
                "cashUsed": "60",
                "hoursNext": "6",
                "cashNext": "16",
            }.items():
                page.locator("#" + field).fill(number)
            assert "Stop" in value("limitDecision")
            page.locator("#cashNext").fill("14.98")
            assert "fits" in value("limitDecision") and "$0.02" in value("remaining")
            page.locator("#reset").click()
            assert (
                "fits" in value("limitDecision") and value("buyerResult") == "-$270.00"
            )
            page.reload()
            assert "Hold" in value("limitDecision")
            page.context.close()
        browser.close()
    assert not errors and not blocked, (errors, blocked)
    print(
        f"{len(checks)} views passed at 320, 768 and 1400 px. File round trips, validation and isolation passed."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--images", type=Path)
    parser.add_argument("--candidates", type=Path)
    opts = parser.parse_args()
    check(opts.images, opts.candidates)
