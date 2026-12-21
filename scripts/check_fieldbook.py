"""Exercise the local editor and its report without network access or actual observations."""

from __future__ import annotations

import argparse
import csv
import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from verification.benchmark import AXE
from verification.browser import launch
from verification.study.analysis import analyze
from verification.study.fieldbook import PUBLIC, fieldbook, report
from verification.study.schema import FIELDS, empty, parse, read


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


def check_use_permissions(page, root):
    # Only invented short codes in a temporary, disconnected browser.
    day = datetime.now(timezone.utc).date()
    today = day.isoformat()
    book = empty(today)
    file = root / "permissions.html"
    file.write_text(fieldbook(book))
    data = book["tables"]

    def add(table, **values):
        assert values.keys() <= FIELDS[table].keys()
        data[table].append({k: values.get(k, "") for k in FIELDS[table]})

    for n in "123":
        add("interviews", agency="Office" + n, contact_state="interviewed", qualified="unknown",
            independent_agency="yes", date=today)
        add("tickets", sequence=n, agency="Office" + n, ticket="Fix" + n, release="Build",
            site="Site" + n, template="T" + n, stack="Stack", split="development", kind="historical",
            scope_ref="Scope" + n, criteria_ref="Criteria" + n, minutes_cap="30", spend_cap_usd="5",
            critical="no")
        add("labels", ticket="Fix" + n, truth="broken", reviewer="Reviewer" + n, independent="yes",
            role="primary", evidence_ref="Seen" + n, blinded="yes")
        add("design", ticket="Fix" + n, approved_agency="Office" + n, approved_release="Build",
            approved_scope="Scope" + n, use_status="permitted", design_permission="Consent" + n,
            design_from=today, design_until=(day + timedelta(days=1)).isoformat(),
            confirmed_on=today, fault_family="duplicate_record")
    parse(book)
    page.goto(file.as_uri())

    def prompt(expected):
        local = root / "invented.json"
        local.write_text(json.dumps(book))
        page.locator("#source").set_input_files([])
        page.locator("#source").set_input_files(local)
        page.locator('#heading').filter(has_text="Discovery").wait_for()
        page.locator("article").first.wait_for()
        page.locator("#nav button").filter(has_text="Optional reuse").click()
        page.locator("#consider").click()
        result = page.locator("#ideas").inner_text()
        assert expected in result, result
        assert not any(s in result for s in ("Consent", "Office", "Fix1", "Site", "Scope"))
        if expected == "No suggestion":
            assert page.locator("#practice button").count() == 0
            assert not page.locator("#exercise").inner_text()
    prompt("arrive twice")
    for family in FIELDS["design"]["fault_family"].lstrip("?").split("|"):
        for grant in data["design"]:
            grant["fault_family"] = family
        prompt("invented example")
        page.locator("#practice button").click()
        sample = page.locator("#exercise")
        assert sample.locator("button").count() == 2
        assert not any(s in sample.inner_text() for s in ("Consent", "Office", "Fix1", "Site", "Scope"))
        sample.locator("button").first.click()
        assert "no effect" in sample.locator("[role=status]").inner_text()
        assert sample.locator("button:disabled").count() == 2
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        assert not sample.inner_text() and not page.locator("#ideas").inner_text()
    for section, field, change in (
        ("design","use_status","withdrawn"), ("design","use_status","withheld"),
        ("design","approved_scope","Other"), ("design","approved_release","Other"),
        ("design","approved_agency","Other"), ("design","confirmed_on",""),
        ("design","design_until",today), ("design","design_permission","scope1"),
        ("design","design_permission","Consent2"), ("tickets","split","blind"),
        ("tickets","kind","synthetic"), ("tickets","template","T2"), ("tickets","site","Site3"),
        ("interviews","independent_agency","unknown"), ("labels","truth","unknown"),
        ("labels","blinded","no"), ("labels","evidence_ref","Seen3"),
    ):
        r = data[section][0]
        first, r[field] = r[field], change
        prompt("No suggestion")
        r[field] = first
    del data["design"]
    prompt("No suggestion")
    assert read(root / "invented.json")["tables"]["design"] == []


def check_independent_review(page, root, audit):
    """The anonymous review works offline, including interruption and resume."""
    from verification.study.masking import review_page

    cards = [
        {"card": f"R{n:024X}", "browser": "pass", "destination": value}
        for n, value in enumerate(("missing", "unknown", "exact"), 1)
    ]
    local = root / "independent.html"
    local.write_text(review_page(cards, "training"))
    page.goto(local.as_uri())
    page.locator("#reference").wait_for()
    audit("review")
    assert page.locator("#card").inner_text() == cards[0]["card"]
    assert page.locator("#finish").is_disabled()
    page.select_option("#judgement", "hold")
    page.fill("#reference", "invalid code")
    assert page.locator("#reference").get_attribute("aria-invalid") == "true"
    page.fill("#reference", "Note1")
    page.click("#next")
    page.select_option("#judgement", "unresolved")
    page.fill("#reference", "note1")
    assert "already in use" in page.inner_text("#notice")
    assert page.inner_text("#count") == "0 of 3 complete"
    page.fill("#reference", "Note2")
    assert page.inner_text("#count") == "2 of 3 complete"
    with page.expect_download() as saved:
        page.click("#save")
    draft = saved.value.path().read_bytes()
    saved.value.delete()
    assert b"Note2" in draft
    page.click("summary")
    payload = {"name": "draft.json", "mimeType": "application/json", "buffer": draft}
    page.set_input_files("#draft", payload)
    page.get_by_text("fresh window", exact=False).last.wait_for()
    assert "fresh window" in page.inner_text("#read")
    page.reload()
    page.click("summary")
    wrong = draft.replace(b"missing", b"unknown", 1)
    page.set_input_files("#draft", {**payload, "buffer": wrong})
    page.get_by_text("Choose an unchanged draft", exact=False).wait_for()
    assert page.inner_text("#count") == "0 of 3 complete"
    page.set_input_files("#draft", payload)
    page.get_by_text("Draft restored.").wait_for()
    assert page.input_value("#reference") == "Note2"
    page.click("#gap")
    assert page.locator("#card").inner_text() == cards[2]["card"]
    page.select_option("#judgement", "advance")
    page.fill("#reference", "Note3")
    page.click("#back")
    assert page.input_value("#judgement") == "unresolved"
    audit("review-complete")
    with page.expect_download() as export:
        page.click("#finish")
    choices = list(csv.DictReader(export.value.path().read_text().splitlines()))
    export.value.delete()
    assert choices == [
        {**card, "judgement": decision, "reference": f"Note{n}"}
        for n, (card, decision) in enumerate(zip(cards, ("hold", "unresolved", "advance")), 1)
    ]
    assert page.evaluate("!localStorage.length && !sessionStorage.length")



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
            if width == 320:
                check_use_permissions(page, root)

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

            check_independent_review(page, root, audit)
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
            assert page.locator("#nav button").count() == len(FIELDS)
            page.locator("#nav button").filter(has_text="Monthly costs").click()
            assert "Close a finished agency month" in page.locator("main").inner_text()
            audit("monthly")
            page.locator("#nav button").filter(has_text="Optional reuse").click()
            page.locator("#consider").click()
            assert "Practice records" in page.locator("#ideas").inner_text()
            audit("optional")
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
