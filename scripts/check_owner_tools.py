"""Owner-only Studio, checkout and release regression checks on a temporary dashboard."""

from __future__ import annotations

from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect


def packet(data):
    return {
        "name": "sample.json",
        "mimeType": "application/json",
        "buffer": json.dumps(data, ensure_ascii=False).encode(),
    }


def check_owner_tools(browser, url, owner, images: Path | None = None):
    assert re.fullmatch(r"http://127\.0\.0\.1:\d+", url)
    ctx = browser.new_context(
        service_workers="block",
        reduced_motion="reduce",
        viewport={"width": 390, "height": 850},
    )
    ctx.add_init_script(
        "localStorage.setItem('lz_onboarded','1');sessionStorage.setItem('lz_splashed','1')"
    )
    blocked, calls, errors = [], [], []
    main_repo = "Autonomous-AI-Company-OS"
    git = "https://github.com/lazynextai/" + main_repo
    saved = "2026-01-02T00:00:00Z"
    rev = "a" * 40
    copy = {
        "saved": saved, "revision": rev,
        "repo": {"name": main_repo, "html_url": git, "language": "Python", "description": "Saved description",
                 "forks_count": 1, "stargazers_count": 3, "updated_at": saved},
        "readme": "Saved owner notes", "languages": {"Python": 12, "JavaScript": 4},
        "commits": [{"sha": rev, "html_url": git + "/commit/" + rev,
                     "commit": {"message": "Saved change", "author": {"date": saved}}}],
    }
    interrupted = True
    copies = []

    def handle(route):
        r = route.request
        path = urlsplit(r.url).path
        if not r.url.startswith(url + "/"):
            blocked.append(r.resource_type)
            return route.abort()
        if path in ("/api/studio", "/api/websearch", "/api/billing"):
            calls.append((path, r.method))
            if path == "/api/studio":
                if r.method == "POST":
                    data = r.post_data_json
                    assert data == {
                        "mode": "plan",
                        "text": "Create a sample planting plan.",
                        "confirm": True,
                    }
                    assert r.headers.get("x-lz-confirm") == "mutate"
                return route.fulfill(
                    json={
                        "enabled": True,
                        "used": len(calls),
                        "maximum": 10,
                        "answer": "Use a sample pot.",
                    }
                )
            if path == "/api/websearch":
                assert r.post_data_json == {"q": "invented plants", "limit": 4}
                return route.fulfill(
                    json={
                        "results": [
                            {
                                "url": "https://book.invalid/guide",
                                "title": "Book",
                                "snippet": "Planting example.",
                            },
                            {
                                "url": "javascript:void(1)",
                                "title": "Example",
                                "snippet": "Never show this link.",
                            },
                        ]
                    }
                )
            assert r.method == "POST" and r.post_data_json == {
                "plan": "Team",
                "mode": "test",
            }
            return route.fulfill(
                json={
                    "mode": "test",
                    "checkout_url": "https://test.checkout.dodopayments.com/session/cks_Sample123",
                }
            )
        if path == "/api/code":
            assert r.method == "GET"
            q = parse_qs(urlsplit(r.url).query)
            if q == {"view": ["list"]}:
                return route.fulfill(json=[copy["repo"]], headers={"x-lazynext-release-copy": saved} if interrupted else {})
            if q == {"view": ["release"]}:
                copies.append(True)
                return route.fulfill(json=copy)
            if q.get("repo") == [main_repo]:
                view = q["view"][0]
                assert view in {"repo", "languages", "commits", "readme"}
                if view == "readme":
                    return route.fulfill(body="Current notes")
                if view == "repo":
                    return route.fulfill(json={**copy["repo"], "description": "Current description"})
                marker = {"x-lazynext-release-copy": saved} if interrupted and view == "commits" else {}
                return route.fulfill(json=copy[view], headers=marker)
            file = "worker/src/workspace/receipts.ts"
            assert q == {"view": ["file"], "path": [file]}
            return route.fulfill(
                content_type="text/plain",
                body=(Path(__file__).resolve().parents[1] / file).read_bytes(),
            )
        if path == "/api/release" and r.method == "GET":
            return route.fulfill(json={"revision": "a" * 40})
        return route.continue_()

    ctx.route("**/*", handle)
    p = ctx.new_page()
    p.on("pageerror", lambda exc: errors.append(exc.name))
    p.set_default_timeout(9000)
    try:
        for route in ("/studio", "/checkout-test", "/deployments", "/code", "/code/" + main_repo):
            p.goto(url + route)
            assert urlsplit(p.url).path == "/login"
        ctx.add_cookies([{"name": "lazynext_session", "value": owner, "url": url, "httpOnly": True}])
        region = p.locator("main")

        def button(name):
            return region.get_by_role("button", name=name, exact=True)

        def hit(name):
            button(name).click()

        def section(name):
            region.get_by_role("navigation", name="Studio sections").get_by_role(
                "button", name=name, exact=True
            ).click()

        def save(name):
            with p.expect_download() as file:
                hit(name)
            assert file.value.path().stat().st_size > 20
            return file.value.path()

        def measure(label):
            for width in (320, 768, 1440):
                p.set_viewport_size({"width": width, "height": 920})
                assert p.evaluate("document.documentElement.scrollWidth<=innerWidth"), (
                    label,
                    width,
                )
            if images:
                p.screenshot(path=images / (label + ".png"), full_page=True)

        p.goto(url + "/studio")
        expect(region.get_by_role("heading", name="Company Studio")).to_be_visible()
        hit("Service example")
        expect(region.get_by_label("Project name")).to_have_value("Paper & Pine")
        region.get_by_label("Project name").fill("Willow Shop")
        html = save("Save page").read_text()
        assert "Willow Shop" in html and "<details>" in html and "<script" not in html
        measure("studio")
        section("Writing")
        region.get_by_label("Email draft").fill("Write to a sample shop only.")
        section("Budget")
        hit("Add result")
        region.get_by_label("Channel").select_option("Social")
        hit("Add result")
        expect(region.get_by_text("That would exceed", exact=False)).to_be_visible()
        hit("Pause entries")
        expect(button("Add result")).to_be_disabled()
        hit("Resume entries")
        hit("Undo last entry")
        hit("Add result")
        section("Artwork")
        png = save("Save PNG").read_bytes()
        assert png[:8] == b"\x89PNG\r\n\x1a\n" and int.from_bytes(png[16:20], "big") == 1080
        hit("Wide")
        assert int.from_bytes(save("Save PNG").read_bytes()[16:20], "big") == 1280
        hit("Build all")
        pack = save("Save review pack").read_text()
        assert "Willow Shop" in pack and "sample shop only" in pack and "9.50" in pack
        request = json.loads(save("Save workspace request").read_text())
        assert request["brief"]["title"] == "Practice · Willow Shop"
        assert set(request) == {"format", "brief"}
        project = json.loads(save("Save project").read_text())
        section("Brief")
        hit("Product example")
        hit("Build all")
        region.get_by_text("Version history (2)", exact=True).click()
        region.get_by_label("Earlier drafts").select_option("0")
        hit("Restore draft")
        expect(region.get_by_label("Project name")).to_have_value("Willow Shop")
        upload = region.get_by_label("Choose Studio project")
        upload.set_input_files(packet({**project, "send": True}))
        expect(region.get_by_text("No changes made.", exact=False)).to_be_visible()
        upload.set_input_files(packet(project))
        hit("Open saved project")
        section("Inbox")
        hit("Load seven examples")
        expect(region.get_by_text("3 waiting · 0 drafts · 4 held or skipped")).to_be_visible()
        hit("Draft waiting replies")
        expect(region.get_by_text("0 waiting · 3 drafts · 4 held or skipped")).to_be_visible()
        assert "refund" not in save("Save reply drafts").read_text().lower()
        hit("Undo last batch")
        hit("Draft daily while open")
        hit("Pause daily drafting")
        region.get_by_role("textbox", name="Reply draft 1", exact=True).fill(
            "Hold this invented draft for review."
        )
        weekly = save("Save seven-day plan").read_text()
        assert "Weekly newsletter" in weekly and "Video script" in weekly
        saved = json.loads(save("Save project").read_text())
        assert saved["revisions"][-1]["inbox"]["messages"][0]["reply"].startswith("Hold this")
        measure("inbox")
        section("Questions")
        section("Inbox")
        expect(button("Draft daily while open")).to_be_visible()
        section("Questions")
        record = {
            "format": "lazynext-company/1",
            "records": [{"id": "LN-" + "e" * 32, "stage": "review", "minutes": 12, "cents": 80}],
            "space": {},
        }
        data = {
            "archive": record,
            "checksum": sha256(json.dumps(record, separators=(",", ":")).encode()).hexdigest(),
        }
        region.get_by_label("Open company export").set_input_files(packet(data))
        expect(region.get_by_text("1 waiting for review.", exact=False)).to_be_visible()
        hit("What did jobs in review cost?")
        expect(region.get_by_text("$0.80 recorded cost", exact=False)).to_be_visible()
        summary = save("Save totals").read_text()
        assert "review,1,12,0.80" in summary and "LN-" not in summary
        region.get_by_label("Open company export").set_input_files(packet({**data, "checksum": "0" * 64}))
        expect(region.get_by_text("No figures loaded.", exact=False)).to_be_visible()
        expect(region.get_by_text("1 waiting for review.", exact=False)).to_have_count(0)
        region.get_by_placeholder("How does rollback work?").fill("rollback")
        region.get_by_text("What if an update fails?", exact=True).click()
        hit("Put excerpt in AI box")
        expect(region.get_by_label("Text for AI")).to_have_value(re.compile("def _recover"))
        if button("Check and open file").is_enabled():
            hit("Check and open file")
            region.get_by_label("Search within file").fill("function summarize")
            region.get_by_role("button", name=re.compile(r"Explain line \d+ in AI box")).click()
            expect(region.get_by_label("Text for AI")).to_have_value(re.compile("function summarize"))
        assert not calls
        hit("Use current brief")
        region.get_by_label("Text for AI").fill("Create a sample planting plan.")
        expect(button("Ask once")).to_be_disabled()
        region.get_by_label("I checked the text.", exact=False).check()
        hit("Ask once")
        expect(region.get_by_text("Use a sample pot.", exact=True)).to_be_visible()
        expect(button("Ask once")).to_be_disabled()
        hit("Check allowance")
        expect(region.get_by_text("2 of 10 attempts", exact=False)).to_be_visible()
        region.get_by_label("Public topic", exact=True).fill("invented plants")
        hit("Search the web")
        expect(region.get_by_role("link", name="Book", exact=True)).to_be_visible()
        expect(region.get_by_text("Never show this link.")).to_have_count(0)
        hit("Review excerpts for AI")
        expect(region.get_by_label("Text for AI")).to_have_value(re.compile("Planting example"))
        measure("questions")
        p.goto(url + "/checkout-test")
        p.wait_for_load_state()
        hit("Start a private copy")
        hit("Delay the receipt")
        expect(region.get_by_text("Waiting for the shop receipt", exact=True)).to_be_visible()
        hit("Deliver the late receipt")
        hit("Repeat the same receipt")
        hit("Record a second charge")
        region.get_by_text("History and receipt", exact=True).click()
        assert "Review required" in save("Save test receipt").read_text()
        hit("End and clear copy")
        for plan, expected in (("Review", 16), ("Scale", 25), ("Team", 25)):
            region.get_by_role("button", name=re.compile("^" + plan + r"\s")).click()
            hit("Run all " + plan + " checks")
            expect(
                region.get_by_text(f"{expected} of {expected} checks matched", exact=True)
            ).to_be_visible()
            assert save("Save all checks").read_text().count("PASS ") == expected
        region.get_by_text("Check the displayed total", exact=True).click()
        for label, amount in [
            ("Original price", "49"),
            ("Added fees and tax", "5.01"),
            ("Displayed total", "54"),
        ]:
            region.get_by_label(label, exact=True).fill(amount)
        expect(region.get_by_text("Difference USD 0.01", exact=False)).to_be_visible()
        region.get_by_label("Displayed total").fill("54.01")
        expect(region.get_by_text("The amounts add up to USD 54.01", exact=False)).to_be_visible()
        expect(button("Prepare test link")).to_be_disabled()
        region.get_by_label("I want to create a Dodo", exact=False).check()
        hit("Prepare test link")
        expect(region.get_by_role("link", name="Open Dodo test checkout")).to_have_attribute(
            "rel", "noopener noreferrer"
        )
        hit("Clear link")
        expect(button("Prepare test link")).to_be_disabled()
        measure("checkout")
        p.goto(url + "/deployments")
        expect(region.get_by_text("Version " + "a" * 12, exact=True)).to_be_visible()
        upload = region.get_by_label("Choose release record")
        upload.set_input_files(packet(project))
        expect(region.get_by_role("alert")).to_be_visible()
        upload.set_input_files(
            packet(
                {
                    "format": "ln-release/1",
                    "revision": "a" * 40,
                    "approved": False,
                    "sites": ["public"],
                    "events": [
                        {"at": "2025-01-02T00:00:00Z", "site": None, "step": t}
                        for t in ("checking", "rehearsed")
                    ],
                    "status": "rehearsed",
                    "files": {},
                    "attempted": [],
                    "versions": {},
                }
            )
        )
        expect(
            region.get_by_role("heading", name=re.compile("^Checked without publishing"))
        ).to_be_visible()
        hit("Clear record")
        measure("releases")
        p.goto(url + "/code")
        expect(region.get_by_text("GitHub could not load the full list.", exact=False)).to_be_visible()
        region.get_by_role("link", name=re.compile(main_repo)).click()
        expect(region.get_by_text("Saved release copy")).to_be_visible()
        expect(region.get_by_text("Saved description")).to_be_visible()
        notes = region.get_by_role("region", name="Project notes · README")
        expect(notes).to_contain_text("Saved owner notes")
        expect(notes).to_have_attribute("tabindex", "0")
        expect(region.get_by_text("Saved change")).to_be_visible()
        expect(region.get_by_text("Python 75%")).to_be_visible()
        expect(region.get_by_text("Current notes")).to_have_count(0)
        expect(region.get_by_role("link", name=rev[:12], exact=True)).to_have_attribute("href", git + "/tree/" + rev)
        measure("saved-project")
        interrupted = False
        p.reload()
        expect(region.get_by_text("Current description")).to_be_visible()
        expect(region.get_by_text("Current notes")).to_be_visible()
        expect(region.get_by_text("Saved release copy")).to_have_count(0)
        assert len(copies) == 1
        p.goto(url + "/code")
        region.get_by_role("link", name="Ask about this version").click()
        expect(region.get_by_role("combobox", name="Source file", exact=True)).to_be_visible()
        assert calls == [
            ("/api/studio", "POST"),
            ("/api/studio", "GET"),
            ("/api/websearch", "POST"),
            ("/api/billing", "POST"),
        ], calls
        assert not blocked and not errors, (blocked, errors)
    finally:
        ctx.close()


if __name__ == "__main__":
    from playwright.sync_api import sync_playwright
    from scripts.check_delivery_dashboard import fixture, dashboard, launch

    with fixture() as f, dashboard(f) as (base, owner), sync_playwright() as api:
        browser = launch(api)
        check_owner_tools(browser, base, owner)
        browser.close()
        print("Local owner tools passed without a network provider.")
