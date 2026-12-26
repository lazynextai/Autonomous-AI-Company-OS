"""Exercise the marketing assets with no network, customer or provider access."""
from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from verification.benchmark import AXE, ROOT
from verification.browser import launch

PUBLIC = ROOT / "marketing/public"
ORIGIN = "https://lazynext.com"
CSP = next(line.split(": ",1)[1] for line in (PUBLIC / "_headers").read_text().splitlines()
           if "Content-Security-Policy:" in line)
ARTICLE = "blog/three-times-our-own-metrics-lied-to-us/"
PAGES = ("", "practice", "outcomes", "retry", "replay", "handover", "sample", "pilot", "pricing", "docs", "benchmark", "legal", "privacy", "terms", "accessibility", ARTICLE)


def partial_outage(targets: list[str]):
    readings = {
        "checkedAt": "2026-12-16T08:12:31Z",
        "pages": [
            {"url": url, "status": code}
            for url, code in zip(targets, (200, 503, 302, None, 200), strict=True)
        ],
    }
    return lambda route: route.fulfill(json=readings)


def focus_probe() -> str:
    # Serialize the actual Worker callback, as the headless renderer does.
    js = """
        import {loadModule} from "./test/helpers/lift.mjs";
        const {readFocusState} = loadModule("scrape.ts", {}, ["readFocusState"]);
        process.stdout.write(readFocusState.toString());
    """
    return subprocess.check_output(["node", "--input-type=module", "-e", js], text=True, timeout=20,
                                   cwd=ROOT / "worker")


def check_focus_coverage(page, probe: str):
    # The homepage cards have rounded corners. The background outside the
    # painted card is not an overlay in front of the keyboard target.
    card = page.locator("a.tile").first
    card.scroll_into_view_if_needed()
    card.focus()

    def classification():
        result = page.evaluate(probe, "a, button")
        assert "ACCESSIBILITY CHECK" in result["entry"].upper()
        return result["hidden"], result["partial"]

    assert classification() == (False, False)
    for part in ("centre", "edge", "full"):
        card.evaluate("""(el, part) => {
            const r = el.getClientRects()[0];
            const cover = document.createElement("div");
            cover.id = "test-cover";
            Object.assign(cover.style, {
                position: "fixed", zIndex: "123", background: "black",
                left: r.left + "px", width: r.width + "px",
                top: (part === "centre" ? r.top + r.height / 2 - 10 : r.top) + "px",
                height: (part === "full" ? r.height : 20) + "px",
            });
            document.body.append(cover);
        }""", part)
        assert classification() == (part == "full", part != "full"), part
        page.locator("#test-cover").evaluate("el => el.remove()")
    assert classification() == (False, False)


def check_history(page, width: int, failures: list):
    """Exercise keyboard and accessibility checks after GitHub links appear."""
    repo = "lazynextai/Autonomous-AI-Company-OS"
    fixture = {"message": "Fix <em>report</em> & support\nMore detail",
               "author": {"name": "Author & reviewer", "date": "2026-12-16T00:00:00Z"}}
    rows = [{"sha": f"{i:07x}" + "a" * 33, "commit": fixture,
             "html_url": "https://example.invalid/unused"} for i in range(17)]
    calls = []

    def feed(route):
        calls.append(route.request.url)
        route.fulfill(json=rows, headers={"Access-Control-Allow-Origin": ORIGIN})

    page.route(f"https://api.github.com/repos/{repo}/commits?per_page=*", feed)
    for path, root, count in (("status", "#history", 5), ("changelog", "#live", 15)):
        page.goto(ORIGIN + "/" + path)
        links = page.locator(root + " a")
        links.first.wait_for()
        assert calls[-1].endswith(f"per_page={count}")
        assert links.count() == count
        if path == "status":
            assert not page.locator("#history-note").count()
        assert page.locator(root + " em").count() == 0
        assert "Fix <em>report</em> & support" in page.locator(root).inner_text()
        for i, link in enumerate(links.all()):
            assert link.get_attribute("href") == f"https://github.com/{repo}/commit/" + rows[i]["sha"]
            assert link.evaluate("el => getComputedStyle(el).textDecorationLine.includes('underline')")
            assert link.evaluate("el => el.getBoundingClientRect().height >= 44")
        links.first.focus()
        page.keyboard.press("Tab")
        assert links.nth(1).evaluate("el => el === document.activeElement")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        if width in (390, 1440):
            page.add_script_tag(path=str(AXE))
            issues = page.evaluate("""async () => (await axe.run(document, {
                runOnly: {type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]}
            })).violations.map(item => [item.id, item.nodes.length])""")
            if issues:
                failures.append((width, path, issues))
    if width == 1440:
        # Unusable rows must leave the fallback in place, not broken links.
        rows[:] = [None, {"sha": "bad", "commit": fixture}, {"sha": "a" * 40, "commit": {}}]
        page.goto(ORIGIN + "/status", wait_until="networkidle")
        assert page.locator("#history-note").is_visible()
        assert page.locator("#history a").count() == 0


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
            network = []

            def respond(route, _request=None, *, calls=calls, network=network):
                request = route.request
                url = urlsplit(request.url)
                if url.scheme in ("http", "https"):
                    network.append(request.url)
                if url.hostname == "lazynext.com" and request.method == "GET":
                    target = PUBLIC / (url.path.lstrip("/") or "index")
                    if url.path.endswith("/") and url.path != "/":
                        target = target / "index.html"
                    if not target.suffix:
                        target = target.with_suffix(".html")
                    if target.resolve().is_relative_to(PUBLIC) and target.is_file():
                        return route.fulfill(path=target, headers={"Content-Security-Policy": CSP})
                calls.append(request.method)
                route.abort()

            context.route("**/*", respond)
            for path in PAGES:
                before_load = len(network)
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
                if images and width in [390,1440] and path in ["","practice","outcomes","retry","sample","replay","handover","pilot","benchmark"]:
                    page.screenshot(path=images / f"{path or 'home'}-{width}.png", full_page=True)
                    if path == "":
                        page.screenshot(path=images / f"headline-{width}.png")
                page.keyboard.press("Tab")
                assert page.locator(".skip").evaluate("(el) => el === document.activeElement")
                page.keyboard.press("Enter")
                assert page.locator("main").evaluate("(el) => el === document.activeElement")
                if page.evaluate("document.documentElement.scrollWidth>window.innerWidth+1"):
                    failures.append((width, path, "overflow"))
                if path in {ARTICLE, "docs", "benchmark"}:
                    samples = page.locator("pre[role=region][aria-label]").all()
                    assert len(samples) == {"docs": 2, "benchmark": 3, ARTICLE: 1}[path]
                    for sample in samples:
                        assert sample.get_attribute("tabindex") == "0"
                        sample.focus()
                        assert sample.evaluate("el => el === document.activeElement")
                        assert sample.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
                if path in {"", "sample"}:
                    assert page.locator("#result").inner_text() == "Blocked"
                    page.get_by_role("button", name="Retest").focus()
                    page.keyboard.press("Space")
                    assert page.locator("#counts").inner_text() == "2 of 2 records received"
                    assert page.locator("#result").inner_text() == "Ready for review"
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
                elif path == "practice":
                    page.wait_for_load_state("networkidle")
                    # All required assets must arrive with the HTML even during a release.
                    assert page.locator("#setup").is_visible() and page.locator("#startup").is_hidden()
                    assert all(urlsplit(url).path in {"/practice", "/favicon.ico", "/favicon.svg", "/favicon.png"}
                               for url in network[before_load:]), network[before_load:]
                    count = len(network)
                    shop = page.locator("#test-shop")
                    assert shop.is_visible()
                    shop.locator("#shop-tests").click()
                    assert "41 of 41" in shop.locator("#shop-note").inner_text()
                    assert shop.locator("#shop-list li").count() == 41
                    shop.locator("#shop-month").click()
                    def action(key):
                        shop.locator('[data-action="'+key+'"]').click()
                    action("delayed")
                    assert shop.locator("#shop-provider").inner_text() == "$49.00"
                    assert shop.locator("#shop-ledger").inner_text() == "$0.00"
                    action("deliver")
                    action("replay")
                    assert shop.locator("#shop-ledger").inner_text() == "$49.00"
                    assert shop.locator("#shop-provider").inner_text() == "$49.00"
                    action("endLater")
                    assert "Renewal off" in shop.locator("#shop-status").inner_text()
                    action("resume")
                    action("duplicate")
                    assert shop.locator("#shop-provider").inner_text() == "$98.00"
                    assert shop.locator("#shop-status").inner_text() == "Review required"
                    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
                    shop.locator("#shop-clear").click()
                    shop.locator("#shop-once").click()
                    action("paid")
                    action("half")
                    action("refund")
                    assert shop.locator("#shop-ledger").inner_text() == "$0.00"
                    assert not shop.locator("[data-action=renew]").count()
                    shop.locator("#shop-clear").click()
                    assert shop.locator("#shop-history").inner_text() == ""
                    page.locator("#goal").fill("A budget check for a pretend agent and a newsletter")
                    page.locator("#spent").fill("1.55")
                    page.locator("#limit").fill("1.25")
                    page.locator("#goal").press("End")
                    page.locator("#goal").press("Space")
                    assert page.locator("#checks li").count() == 2
                    assert "$1.55 spent of $1.25" in page.locator("#picks").inner_text()
                    page.locator("#quick-run").click()
                    assert "$0.30" in page.locator("#reason").inner_text()
                    for step in ["incomplete", "complete", "review", "changed"]:
                        page.locator(f'[data-action="{step}"]').click()
                    assert "Reopened" in page.locator("#flag").inner_text()
                    page.locator("#open-note").click()
                    assert page.locator("#topic-code").inner_text() == "LAB-AI-SU"
                    note = page.locator("#note-body").inner_text()
                    assert "Review withdrawn" in note and "pretend agent" not in note
                    assert len(network) == count, network[count:count+4]
                elif path == "outcomes":
                    desk = page.locator("#outcome-desk")
                    assert desk.is_visible()
                    picker = desk.locator("#outcome-kind")
                    assert picker.locator("option").count() == 12
                    page.wait_for_load_state("networkidle")
                    count = len(network)
                    for option in picker.locator("option").all():
                        picker.select_option(option.get_attribute("value"))
                        assert "hold" in desk.locator("#outcome-state").inner_text().lower()
                        desk.locator("#outcome-repair").click()
                        assert "human review" in desk.locator("#outcome-title").inner_text()
                        desk.locator("#outcome-repair").click()
                        assert "reopened" in desk.locator("#outcome-state").inner_text().lower()
                    desk.locator("#outcome-mode").select_option("partial")
                    assert desk.locator("#outcome-state").inner_text().lower() == "leave open"
                    assert len(network) == count, network[count:count+4]
                elif path == "retry":
                    replay = page.locator("#saved-order")
                    def load_steps(data):
                        replay.locator("#saved-file").set_input_files({
                            "name": "order.json", "mimeType": "application/json", "buffer": data,
                        })

                    replay.locator("#saved-sample").click()
                    assert "ACEBaceb" in replay.locator("#saved-status").inner_text()
                    replay.locator("#saved-clear").click()
                    assert replay.locator("#saved-detail").is_hidden()
                    assert replay.locator("#saved-file").evaluate("node => document.activeElement === node")
                    lab = page.locator("#retry-lab")
                    assert lab.is_visible()
                    assert lab.locator("#retry-final").inner_text() == "Looks right"
                    assert lab.locator("#retry-verdict").inner_text() == "Hold for review"
                    assert lab.locator("#retry-count").inner_text() == "8"
                    assert lab.locator("#retry-missed").inner_text() == "2"
                    lab.locator("#retry-partial").focus()
                    page.keyboard.press("Enter")
                    assert "2 orders fixed, 4 newly broken" in lab.locator("#retry-delta").inner_text()
                    assert lab.locator("#retry-verdict").inner_text() == "This order matches"
                    lab.locator("#retry-show").click()
                    assert "Extra row" in lab.locator("#retry-events").inner_text()
                    assert lab.locator("#retry-verdict").inner_text() == "Hold for review"
                    lab.locator("#retry-after").focus()
                    page.keyboard.press("Space")
                    assert lab.locator("#retry-verdict").inner_text() == "Matches"
                    assert lab.locator("#retry-missed").inner_text() == "0"
                    for fault, symptom in (("double","Extra row"), ("shifted","New number"),
                                           ("incomplete","No reading"), ("address","Wrong address"),
                                           ("reversed","Missing row"), ("list","Wrong list")):
                        lab.locator("#retry-kind").select_option(fault)
                        assert symptom in lab.locator("#retry-events").inner_text()
                        assert lab.locator("#retry-before").get_attribute("aria-pressed") == "true"
                    lab.locator("#retry-forms").select_option("3")
                    page.locator("#retry-lab[data-ready=true]").wait_for(timeout=20000)
                    assert lab.locator("#retry-count").inner_text() == "15,840"
                    assert lab.locator("#retry-missed").inner_text() == "10,800"
                    lab.locator("summary").click()
                    for letter in "FACEBDE":
                        lab.locator('#retry-letters button[value="' + letter + '"]').click()
                    assert lab.locator("#retry-events li").count() == 7
                    load_steps(b'{"format":"lazynext-order/1","forms":3,"steps":"FACEBDE"}')
                    replay.locator("#saved-status").filter(has_text="FACEBDE").wait_for()
                    assert replay.locator("#saved-outcomes li").count() == 13
                    assert lab.locator("#retry-letters button:enabled").count() == 0
                    assert lab.locator("#retry-verdict").inner_text() == "Hold for review"
                    assert not page.evaluate("document.documentElement.scrollWidth>window.innerWidth+1")
                    with page.expect_download() as download:
                        lab.locator("#retry-save").click()
                    assert json.loads(download.value.path().read_bytes()) == {
                        "format":"lazynext-order/1", "forms":3, "steps":"FACEBDE",
                    }
                    download.value.delete()
                    lab.locator("#retry-undo").click()
                    assert lab.locator("#retry-verdict").inner_text() == "Matches"
                    lab.locator("#retry-reset").click()
                    assert lab.locator("#retry-events li").count() == 3
                    flow = page.locator("#overlap-lab")
                    flow.wait_for()
                    for kind, total, steps in [
                        ("shared", "1,372", "ABab"), ("double", "1,292", "ABCabc"),
                        ("second", "124", "ACEBaceb")
                    ]:
                        flow.locator("#overlap-kind").select_option(kind)
                        assert flow.locator("#overlap-both").inner_text() == total + " of 1,544"
                        assert flow.locator("#overlap-alone").inner_text() == "0 of 22"
                        assert flow.locator("#overlap-left").inner_text() == "0 of 1,566"
                        assert "Hold at step" in flow.locator("#overlap-result").inner_text()
                        assert flow.locator("#overlap-order li").count() == len(steps)
                        flow.locator("summary").click()
                        assert "First problem" in flow.locator("#overlap-order").inner_text()
                        flow.locator("summary").click()
                        for mode in ("alone","together","repaired"):
                            flow.locator(f'[data-timing="{mode}"]').click()
                            assert ("Hold" in flow.locator("#overlap-result").inner_text()) == (mode=="together")
                            assert flow.locator("button[aria-pressed=true]").count() == 1
                        with page.expect_download() as file:
                            flow.locator("#overlap-file").click()
                        assert json.loads(file.value.path().read_bytes()) == {
                            "format":"lazynext-overlap/1","pair":"AB","steps":steps
                        }
                        load_steps(file.value.path().read_bytes())
                        replay.locator("#saved-status").filter(has_text=steps).wait_for()
                        assert replay.locator("#saved-outcomes li").count() == 4
                        file.value.delete()
                    replay.locator("summary").click()
                    assert "Hidden at the end" in replay.locator("#saved-outcomes").inner_text()
                    for payload in (b'{"extra":"private-example"}', b"X"*257, b"{", b"[]"):
                        load_steps(payload)
                        replay.locator("#saved-status").filter(has_text="unchanged").wait_for()
                        assert not replay.locator("#saved-file").input_value()
                        assert not replay.locator("#saved-outcomes li").count()
                        assert "private-example" not in page.locator("body").inner_text()
                    assert not page.evaluate("document.documentElement.scrollWidth>window.innerWidth+1")
                elif path == "docs":
                    panels = page.locator("#connectors details")
                    assert panels.count() == 2
                    for panel in panels.all():
                        panel.locator("summary").focus()
                        page.keyboard.press("Enter")
                        assert panel.evaluate("el => el.open")
                    assert page.locator("#connectors details code:visible").count() == 45
                    if page.evaluate("document.documentElement.scrollWidth>window.innerWidth+1"):
                        failures.append((width, path, "open connector list overflow"))
                elif path == "handover":
                    page.wait_for_load_state("networkidle")
                    initial = network.copy()
                    chooser = page.locator("#scenario")
                    current = page.locator(".joint-case:visible")
                    status = page.locator("#call-reply")
                    assert chooser.locator("option").count() == 7
                    assert current.locator(".altered").count() == 2
                    for scenario, correct in [
                        ("balance", "stop"), ("same", "review"), ("lost", "stop"),
                        ("switch", "stop"), ("late", "stop"), ("route", "stop"), ("gap", "unknown")
                    ]:
                        assert chooser.input_value() == scenario
                        assert not status.inner_text()
                        assert current.locator("tbody tr").count() == 6
                        wrong = "stop" if correct != "stop" else "review"
                        page.locator(f'[data-call="{wrong}"]').click()
                        assert "different" in status.inner_text()
                        page.locator(f'[data-call="{correct}"]').focus()
                        page.keyboard.press("Space")
                        assert "Agreed." in status.inner_text()
                        assert not page.evaluate("document.documentElement.scrollWidth>window.innerWidth+1")
                        if scenario == "balance":
                            with page.expect_download() as example:
                                page.locator("#save-example").click()
                            saved = example.value.path().read_text()
                            assert "Invented data" in saved and "Missing" in saved and "Duplicate" in saved
                            assert "Hold for a fix" in saved and "R5 + R7" in saved
                            if images and width in (1440,390):
                                page.screenshot(path=images / f"decision-{width}.png", full_page=True)
                        page.locator("#case-next").click()
                        assert chooser.evaluate("el=>el===document.activeElement")
                    assert chooser.input_value() == "balance"
                    chooser.select_option("same")
                    assert current.locator(".altered").count() == 0
                    lab = page.locator("#swap-lab")
                    samples = lab.locator("[data-saved]:visible")
                    finding = lab.locator("#swap-answer")
                    assert samples.count() == 6 and "2 wrong" in finding.inner_text()
                    if images and width in (390, 1440):
                        page.locator("#address-check").screenshot(path=images / f"address-{width}.png")
                    for count in (2, 4, 6):
                        page.locator("#form-count").select_option(str(count))
                        assert samples.count() == count
                        assert "Hold for a fix" in finding.inner_text()
                        samples.nth(0).select_option("?")
                        assert "1 wrong" in finding.inner_text() and "1 unknown" in finding.inner_text()
                        samples.nth(1).select_option("B")
                        assert "Ask for evidence" in finding.inner_text()
                        samples.first.select_option("A")
                        assert "Ready for a person" in finding.inner_text()
                        page.locator("#swap-reset").click()
                        assert "2 wrong" in finding.inner_text()
                        page.locator("#swap-match").focus()
                        page.keyboard.press("Space")
                        assert f"{count} matched" in finding.inner_text()
                        assert not page.evaluate("document.documentElement.scrollWidth>window.innerWidth+1")
                    with page.expect_download() as sample_note:
                        page.locator("#swap-save").click()
                    text = sample_note.value.path().read_text()
                    assert "Invented signups" in text and "typed F  |  saved F" in text
                    assert text.count("typed ") == 6 and "Ready for a person" in text
                    assert network == initial
                    assert page.evaluate("!localStorage.length && !sessionStorage.length")
                elif path == "replay":
                    page.wait_for_load_state("networkidle")
                    before = network.copy()
                    frame = page.locator(".trace-frame:visible")
                    forward = page.locator("#next-round")
                    for name, outcome, steps in (
                        ("split", "unknown", 3), ("reuse", "blocked", 2),
                        ("recover", "verified", 4), ("replace", "blocked", 4),
                        ("wrong", "blocked", 2), ("repair", "accepted", 3),
                        ("lost", "reopened", 4), ("late", "reopened", 4),
                    ):
                        page.locator("#scenario").select_option(name)
                        assert frame.count() == 1 and page.locator("#previous-round").is_disabled()
                        assert frame.get_attribute("data-status") == "blocked"
                        forward.focus()
                        for step in range(1, steps):
                            page.keyboard.press("Enter")
                            assert page.locator("#round-number").inner_text() == f"{step+1} of {steps}"
                            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
                        assert frame.get_attribute("data-status") == outcome
                        assert "Start over" in forward.inner_text()
                        page.locator("#previous-round").click()
                        forward.click()
                        assert frame.get_attribute("data-status") == outcome
                    with page.expect_download() as dl:
                        page.locator("#case-note").click()
                    note = dl.value.path().read_text()
                    assert "INVENTED EXAMPLE" in note and "Reopened" in note
                    assert "Withdraw the handover" in note and "No customer approved" in note
                    assert "Record A" in note and "Records A + C" in note
                    assert network == before
                    if images and width in [390,1440]:
                        page.locator("#replay").screenshot(path=images / f"late-{width}.png")
                    forward.click()
                    assert page.locator("#round-number").inner_text() == "1 of 4"
                elif path == "pilot":
                    page.wait_for_load_state("networkidle")
                    resources = network.copy()
                    assert "0 of 4" in page.locator("#fit").inner_text()
                    boxes = page.get_by_role("checkbox")
                    assert boxes.count() == 4
                    boxes.first.focus()
                    for n in range(4):
                        page.keyboard.press("Space")
                        assert f"{n+1} of 4" in page.locator("#fit").inner_text()
                        if n < 3:
                            page.keyboard.press("Tab")
                    assert page.locator("#outcome").inner_text() == "Possible fit"
                    assert not page.locator("main :is(form,textarea,a[href^='mailto:'])").count()
                    page.locator("#forms").select_option("3")
                    assert "12 across two reviews" in page.locator("#scope").inner_text()
                    assert page.locator("#plan-code").inner_text() == "LN-R3-1111"
                    initial_url = page.url
                    assert "$270.00 short" in page.locator("#savings").inner_text()
                    page.locator("#benefit").fill("270")
                    assert "breaks even" in page.locator("#savings").inner_text()
                    page.locator("#benefit").fill("312.25")
                    assert "$42.25 left" in page.locator("#savings").inner_text()
                    assert "$492.25" in page.locator("#savings").inner_text()
                    page.locator("#avoided").fill("49.50")
                    page.locator("#added").fill("60.5")
                    assert "$31.25 left" in page.locator("#savings").inner_text()
                    page.locator("#rate").fill("0")
                    page.locator("#added").fill("1000")
                    assert "Even at no fee" in page.locator("#savings").inner_text()
                    assert "Infinity" not in page.locator("#savings").inner_text()
                    page.locator("#usual").fill("-1")
                    assert "zero or more" in page.locator("#savings").inner_text()
                    page.locator("#reset-values").click()
                    assert "$270.00 short" in page.locator("#savings").inner_text()
                    with page.expect_download() as file:
                        page.locator("#save-plan").click()
                    assert file.value.suggested_filename == "Lazynext-preparation.txt"
                    text = file.value.path().read_text()
                    assert "LN-R3-1111" in text and "Customer access is closed" in text
                    assert "312.25" not in text and "270.00" not in text
                    assert page.url == initial_url
                    assert resources == network, network[len(resources):]
                    assert page.evaluate("!localStorage.length && !sessionStorage.length")
                    page.locator("#forms").select_option("X")
                    assert "Outside" in page.locator("#scope").inner_text()
                    page.locator("#forms").select_option("1")
                    for option, guidance in [("monitor", "simple monitoring"), ("mail", "cannot prove"),
                                              ("enough", "already trust")]:
                        page.locator("#need").select_option(option)
                        assert guidance in page.locator("#fit").inner_text()
                        assert "Different scope" in page.locator("#outcome").inner_text()
                    page.locator("#need").select_option("review")
                    boxes.first.uncheck()
                    assert "private copy" in page.locator("#remaining").inner_text()
                    page.locator("#reset-plan").click()
                    assert page.locator("#plan-code").inner_text() == "LN-R1-0000"
                    assert page.locator("#need").evaluate("el=>el===document.activeElement")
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
                assert page.locator("#history-note").is_visible()
                page.get_by_text("Some checks are unconfirmed", exact=True).wait_for()
                assert page.locator("[data-check].unknown").count() == 9
                assert page.locator("[data-check].ok").count() == 1
                assert "1 succeeded · 0 errors · 9 unconfirmed" in page.locator("#checked-at").inner_text()
                assert "HTTP 200" in page.locator("[data-check].ok").inner_text()
                # Exercise the same-origin readings with a partial outage.
                targets = page.locator("[data-server]").evaluate_all(
                    "items => items.map(el => el.dataset.check)"
                )
                assert len(targets) == 5
                assert targets[-1] == "https://workspace.lazynext.com/"
                page.route(ORIGIN + "/status/pages.json", partial_outage(targets))
                page.reload()
                page.get_by_text("Some services need attention", exact=True).wait_for()
                assert page.locator("[data-server].ok").count() == 2
                assert "08:12:31 UTC" in page.locator('[data-check="https://workspace.lazynext.com/"].ok').inner_text()
                assert "HTTP 503" in page.locator("[data-server].warn").inner_text()
                assert page.locator("[data-server].unknown").count() == 2
            check_history(page, width, failures)
            context.close()
        context = browser.new_context(java_script_enabled=False, service_workers="block")
        context.route("**/*", respond)
        page = context.new_page()
        for path, needle in (("practice", "Hold the handover."), ("handover", "The footer lost a record."), ("replay", "Reopened"), ("pilot", "Customer access is closed"), ("sample","0 matches"), ("","Blocked")):
            page.goto(ORIGIN + "/" + path)
            assert needle in page.locator("main").inner_text()
            assert not page.locator(".switch, #planner").is_visible()
        context.close()
        browser.close()
    if failures:
        raise AssertionError(failures)
    print(f"{len(PAGES)} pages × 4 viewports, {len(PAGES)*2} axe checks, keyboard paths, script-free fallbacks, status and commit links passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--images", type=Path)
    check(parser.parse_args().images)
