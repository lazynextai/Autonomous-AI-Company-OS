"""Four separate browser profiles against local Workers and disposable D1."""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import subprocess
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from verification.browser import launch

ROOT = Path(__file__).resolve().parents[1]
WEB = "https://workspace.lazynext.com"
DASH = "https://dashboard.lazynext.com"
AXE = ROOT / "worker/node_modules/axe-core/axe.min.js"


class Fixture:
    def __init__(self, browser, pipe, images, audit, agency=False):
        self.web = "https://agency-fixture.lazynext.com" if agency else WEB
        self.browser, self.pipe = browser, pipe
        self.images, self.audit = images, audit
        self.errors = []
        self.checked = 0
        self.scans = 0
        self.expiring_view = False

    def call(self, **command):
        self.pipe.stdin.write(json.dumps(command) + "\n")
        self.pipe.stdin.flush()
        return json.loads(self.pipe.stdout.readline())

    def respond(self, route):
        request = route.request
        u = urlsplit(request.url)
        if request.url == DASH + "/workspace":
            route.fulfill(
                body="<html lang='en'><title>Private test</title></html>",
                content_type="text/html",
            )
            return
        if u.scheme != "https" or u.netloc != urlsplit(self.web).netloc or u.query:
            self.errors.append("Unapproved connection")
            route.abort()
            return
        headers = request.all_headers()
        # WebKit's intercepted requests omit HttpOnly headers from all_headers().
        # Relay the browser's own scoped test cookies for same-origin API reads.
        # All contexts are new, with no filesystem state or real credentials.
        if (
            self.browser.browser_type.name == "webkit"
            and u.path.startswith("/api/")
            and u.path != "/api/open"
            and "cookie" not in headers
        ):
            cookies = request.frame.page.context.cookies(request.url)
            headers["cookie"] = "; ".join(
                c["name"] + "=" + c["value"]
                for c in cookies
                if c["name"] == "__Host-ln_work" and c["secure"] and c["httpOnly"]
            )
        value = self.call(
            path=u.path, method=request.method, headers=headers, body=request.post_data
        )
        if self.expiring_view and request.method == "GET" and re.fullmatch(r"/api/jobs/LN-[0-9a-f]{32}", u.path):
            # Only a view for the expiry timer. The disposable worker never
            # gets any approval from this test and its database is unchanged.
            view = json.loads(base64.b64decode(value["body"]))
            assert view["practice"] and view["stage"] == "work"
            view.update(checkReady=True, proof={
                "release":view["release"], "status":"accepted", "checks":[],
                "expires":int(time.time()*1000)+2400,
            })
            value["body"] = base64.b64encode(json.dumps(view).encode()).decode()
            value["headers"].pop("content-length", None)
            self.expiring_view = False
        route.fulfill(
            status=value["status"],
            headers=value["headers"],
            body=base64.b64decode(value["body"]),
        )

    def page(self, width=1280):
        context = self.browser.new_context(
            viewport={"width": width, "height": 900},
            service_workers="block",
            accept_downloads=True,
        )
        context.route("**/*", self.respond)
        page = context.new_page()
        page.set_default_timeout(5500)
        page.on("pageerror", lambda e: self.errors.append(str(e)[:100]))
        return page

    def owner(self, page):
        page.goto(DASH + "/workspace")
        status = page.evaluate(
            """async ({code,web}) => {
          const reply = await fetch(web + '/api/open', {
            method:'POST',credentials:'include',headers:{'content-type':'text/plain'},
            body:JSON.stringify({code})
          });
          return reply.status;
        }""",
            {"code": self.call(command="owner")["code"], "web": self.web},
        )
        assert status == 200, "Dashboard pass was rejected"
        page.goto(self.web + "/")
        expect(page.locator(".sidebar")).to_be_visible()

    def inspect(self, page, name, widths=(320, 390, 768, 1280)):
        original = page.viewport_size
        for width in widths:
            page.set_viewport_size({"width": width, "height": 900})
            broken = page.evaluate("""() => {
              const root = document.documentElement;
              if (root.scrollWidth <= innerWidth+1) return [];
              return [...document.querySelectorAll('main *')].filter(el =>
                el.getBoundingClientRect().right > innerWidth+2).map(el=>el.tagName+'.'+el.className).slice(0,4);
            }""")
            assert not broken, (name, width, broken)
            assert page.evaluate(
                "document.documentElement.scrollWidth <= innerWidth+1"
            ), (name, width)
            if self.images and width in (390, 1280):
                page.screenshot(
                    path=self.images / f"{name}-{width}.png", full_page=True
                )
            self.checked += 1
        page.set_viewport_size(original)
        if self.audit:
            page.evaluate(AXE.read_text() + "\n;void 0;")
            violations = page.evaluate("""async() => (await axe.run(document)).violations.map(v =>
              [v.id,v.nodes.slice(0,3).map(n=>n.target)])""")
            self.scans += 1
            if violations:
                self.errors.append((name, violations))


@contextmanager
def fixture(engine="chromium", images=None, audit=False, *, agency=False):
    env = {
        k: os.environ[k]
        for k in ("PATH", "HOME", "TMPDIR", "TEMP", "TMP", "SystemRoot")
        if k in os.environ
    }
    if images:
        images.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as pw:
        browser = (
            launch(pw) if engine == "chromium" else getattr(pw, engine).launch(env=env)
        )
        with subprocess.Popen(
            ["node", "worker/scripts/workspace-browser.mjs"] + (["--agency"] if agency else []),
            cwd=ROOT,
            text=True,
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
        ) as pipe:
            try:
                box = Fixture(browser, pipe, images, audit, agency)
                yield box
                assert not box.errors, box.errors
                assert box.call(command="finish")["external"] == 0
                pipe.stdin.close()
                assert pipe.wait(10) == 0
                print(
                    f"{engine}: {box.checked} layout checks, {box.scans} accessibility scans, no outside calls"
                )
            finally:
                browser.close()
                if pipe.poll() is None:
                    pipe.stdin.close()
                    pipe.wait(12)


def click(page, name):
    within = (
        page.locator("dialog[open]") if page.locator("dialog[open]").count() else page
    )
    within.get_by_role("button", name=name, exact=True).first.click()
    expect(page.locator("#app")).not_to_have_attribute("aria-busy", "true")


def fill(page, name, text):
    page.locator(f'[name="{name}"]').first.fill(text)


def compare_handover(box, page, payload, title, inspect=False):
    # Even an edited record cannot choose a URL or transmit any data.
    requests = []

    def record(request):
        requests.append((request.method, urlsplit(request.url).path, request.post_data))

    page.on("request", record)
    try:
        click(page, "Check a saved copy")
        if inspect:
            box.inspect(page, "compare-handovers")
        page.locator("#saved-copy").set_input_files(
            {"name": "stay-private.json", "mimeType": "application/json", "buffer": payload}
        )
        dialog = page.locator("dialog[open]")
        if title is None:
            expect(dialog.locator('[role="alert"]')).to_contain_text("unavailable")
        else:
            expect(dialog.get_by_role("heading", name=title, exact=True)).to_be_visible()
        expect(dialog).not_to_contain_text("stay-private")
        expect(dialog).not_to_contain_text("local edit only")
        if inspect:
            box.inspect(page, "comparison-result")
        click(page, "Close")
    finally:
        page.remove_listener("request", record)
    assert len(requests) == 1 and requests[0][0] == "GET" and requests[0][1].endswith("/handover")
    assert requests[0][2] is None


def setup(box):
    page = box.page()
    page.goto(WEB + "/")
    expect(page.get_by_text("One-time access code")).to_be_visible()
    box.inspect(page, "sign-in")
    box.owner(page)
    expect(page.get_by_role("heading", name="Set up your workspace")).to_be_visible()
    box.inspect(page, "setup")
    fill(page, "name", "Birch Studio")
    fill(page, "goal", "Make it easy to prepare, check and deliver a workshop plan.")
    click(page, "Create company")
    expect(page.get_by_role("heading", name="Work overview")).to_be_visible()
    box.inspect(page, "empty")
    click(page, "New request")
    box.inspect(page, "intake")
    click(page, "Open a blank job")
    expect(page.get_by_role("heading", name="Who can open this job?")).to_be_visible()
    box.inspect(page, "access")
    return page


def invite(box, owner, name, width):
    click(owner, "Create " + name + " code")
    code = owner.locator("#access-code").input_value()
    click(owner, "Close")
    page = box.page(width)
    page.goto(WEB + "/")
    fill(page, "code", code)
    click(page, "Open job")
    expect(page.locator(".sidebar")).to_be_visible()
    assert code not in page.url
    return page


def decision(page, button, note):
    click(page, button)
    fill(page, "note", note)
    for option in page.locator("dialog input[type=checkbox]").all():
        option.check()
    click(page, button)
    expect(page.locator("dialog")).not_to_be_visible()


def read_offline(box, private, public):
    context = box.browser.new_context(offline=True, service_workers="block")
    page = context.new_page()
    page.on(
        "request",
        lambda req: (
            box.errors.append("External reader request")
            if not req.url.startswith("file:")
            else None
        ),
    )
    page.goto((ROOT / "workspace/reader.html").as_uri())

    def check(payload):
        page.locator("#file").set_input_files(
            {
                "name": "test.json",
                "mimeType": "application/json",
                "buffer": json.dumps(payload).encode(),
            }
        )

    check(public)
    expect(page.locator("#status")).to_contain_text("saved handover")
    expect(page.locator("#view")).to_contain_text("Repeat the check")
    expect(page.locator("#view")).to_contain_text("Practice only.")
    expect(page.locator("#view")).not_to_contain_text("Activity")
    page.get_by_role("button", name="Close record").click()
    example = {
        **public["handover"], "audience": "agency",
        "check": {"mode": "pilot", "release": "sample", "checkedTogether": 6,
                  "expires": 1893456000000,
                  "checks": [{"width": width, "result": "pass", "form": form}
                             for form in (1, 2, 3) for width in (390, 1280)]},
    }
    saved = json.dumps(example, separators=(",", ":"), ensure_ascii=False).encode()
    check({"handover": example, "checksum": hashlib.sha256(saved).hexdigest()})
    expect(page.locator("#view")).to_contain_text("Form 3 · 1280 pixels")
    expect(page.locator("#view")).to_contain_text("Check for withdrawal")
    expect(page.locator("#view")).to_contain_text("joint check of 6 records")
    expect(page.locator("#view")).to_contain_text("Check a saved copy")
    page.get_by_role("button", name="Close record").click()
    check(private)
    expect(page.locator("#status")).to_contain_text("All submitted versions match")
    expect(page.locator("#view details")).to_have_count(2)
    box.inspect(page, "reader")
    page.get_by_role("button", name="Close record").click()
    check({**public, "checksum": "0" * 64})
    expect(page.locator("#status")).to_contain_text("Cannot confirm")
    contents = page.locator("#view")
    expect(contents).to_be_empty()
    private["archive"]["job"]["versions"][0]["draft"]["text"] = "replaced version"
    private["checksum"] = hashlib.sha256(
        json.dumps(
            private["archive"], ensure_ascii=False, separators=(",", ":")
        ).encode()
    ).hexdigest()
    check(private)
    expect(page.locator("#status")).to_contain_text("Cannot confirm")
    expect(contents).to_be_empty()
    context.close()


def signup_practice(box, owner):
    """Check the owner can prepare a practice job without authorizing any run."""
    click(owner, "New request")
    fill(owner, "title", "Practice newsletter")
    owner.locator("select[name=kind]").select_option("signup")
    expect(owner.locator("select[name=kind] option[value=pilot]")).to_have_count(0)
    fill(owner, "request", "Use only the invented newsletter form.")
    fill(owner, "success", "Confirm a single record for each attempt.")
    click(owner, "Save request")
    expect(owner.locator("#current-decision")).to_contain_text("Review the proposed plan")
    click(owner, "Show me where")
    expect(owner.locator('form[data-form="plan"]')).to_be_focused()
    fill(owner, "due", "2099-04-24")
    owner.locator("form[data-form=plan] input[type=checkbox]").check()
    click(owner, "Approve plan and start")
    expect(owner.locator("input[name=release]")).to_have_value("build-101")
    click(owner, "Set preview version")
    link = owner.get_by_role("link", name="Open Release checks")
    href = link.get_attribute("href")
    job = owner.url.split("#")[1]
    assert re.fullmatch(r"LN-[0-9a-f]{32}", job)
    assert re.fullmatch(
        re.escape(DASH + "/delivery#job=" + job)
        + r"&check=LN-[0-9a-f]{32}&build=build-101",
        href,
    )
    expect(owner.get_by_text("Practice evidence required")).to_be_visible()
    expect(owner.locator("#current-decision")).to_contain_text("Check the original records")
    click(owner, "Show me where")
    expect(owner.locator("[data-check-panel]")).to_be_focused()
    box.inspect(owner, "practice")
    original = "An unfinished draft which the editor must preserve."
    fill(owner, "text", original)
    click(owner, "Help me draft")
    prompt = owner.locator("dialog [name=prompt]")
    expect(prompt).to_have_value(re.compile("invented newsletter"))
    prompt.fill("Write a short checklist for a sample form.")
    expect(owner.locator("dialog input[type=checkbox]")).not_to_be_checked()
    owner.locator("dialog input[type=checkbox]").check()
    click(owner, "Use one AI request")
    answer = owner.locator("dialog [name=answer]")
    expect(answer).to_have_value(
        "Practice suggestion. Review before use. Write a short checklist for a sample form."
    )
    box.inspect(owner, "suggestion")
    owner.once("dialog", lambda dialog: dialog.accept())
    click(owner, "Use as an unsaved draft")
    expect(owner.locator("[name=text]")).to_have_value(re.compile("short checklist"))
    expect(owner.locator('form[data-form=draft]')).to_have_attribute("data-changed", "yes")
    suggested = owner.locator("[name=text]").input_value()
    fill(owner, "text", "Keep this more recent edit.")
    owner.once("dialog", lambda dialog: dialog.dismiss())
    click(owner, "Undo suggestion")
    expect(owner.locator("[name=text]")).to_have_value("Keep this more recent edit.")
    owner.once("dialog", lambda dialog: dialog.accept())
    click(owner, "Undo suggestion")
    expect(owner.locator("[name=text]")).to_have_value(original)
    expect(owner.locator("[data-do=undo-suggestion]")).to_have_count(0)
    fill(owner, "text", suggested)
    click(owner, "Look for gaps")
    expect(prompt).to_have_value(re.compile("Draft: Practice suggestion"))
    click(owner, "Close")
    fill(owner, "sources", "Practice notes")
    fill(owner, "limits", "No submission yet")
    click(owner, "Save draft")
    click(owner, "Review with AI")
    expect(prompt).to_have_value(re.compile("Draft: Practice suggestion"))
    expect(owner.locator("dialog input[type=checkbox]")).not_to_be_checked()
    click(owner, "Close")
    expect(owner.get_by_role("button", name="Submit for review")).to_have_count(0)
    decision(owner, "Replace this check", "New test window required.")
    assert link.get_attribute("href") != href
    expect(owner.get_by_text("Practice evidence required")).to_be_visible()
    box.expiring_view = True
    click(owner, "Refresh")
    expect(owner.get_by_text("Practice evidence confirmed",exact=True)).to_be_visible()
    fill(owner, "text", "Keep this unsaved practice text during expiry.")
    expect(owner.get_by_text("Evidence expired",exact=True)).to_be_visible()
    expect(owner.locator("#current-decision")).to_contain_text("Pause this handover")
    expect(owner.locator("[name=text]")).to_have_value("Keep this unsaved practice text during expiry.")
    expect(owner.get_by_text("Practice evidence confirmed",exact=True)).to_have_count(0)
    click(owner, "Save draft")
    expect(owner.get_by_text("Practice evidence required")).to_be_visible()
    decision(owner, "Stop job", "Local test complete.")
    click(owner, "Erase stopped job")
    fill(owner, "confirm", job)
    click(owner, "Erase stopped job")
    expect(owner.get_by_role("heading", name="Work overview")).to_be_visible()


def exercise(box, owner):
    client = invite(box, owner, "customer", 390)
    worker = invite(box, owner, "worker", 768)
    reviewer = invite(box, owner, "reviewer", 1100)
    box.inspect(reviewer, "waiting")
    box.inspect(client, "request")
    fill(client, "title", "Summer workshop guide")
    fill(
        client,
        "request",
        "Prepare the room for a writing workshop. Show <div> as literal text.",
    )
    fill(
        client,
        "success",
        "Include steps for the lighting, seating and aisle inspection.",
    )
    click(client, "Submit request")
    expect(client.get_by_text("Request received")).to_be_visible()
    click(owner, "Job")
    box.inspect(owner, "plan")
    decision(owner, "Ask for more details", "How many participants are expected?")
    click(client, "Refresh")
    expect(client.get_by_text("How many participants are expected?")).to_be_visible()
    fill(
        client,
        "request",
        "We have 24 participants and four lamps. Show <div> as literal text.",
    )
    click(client, "Submit request")
    click(owner, "Refresh")
    owner.locator("select[name=role]").first.select_option("maker")
    owner.locator("select[name=specialty]").first.select_option(index=1)
    def current_tasks():
        return owner.locator(".task-item").evaluate_all(
            "(rows) => rows.map(r => [...r.querySelectorAll('input,select')].map(f => f.value))"
        )
    previous_tasks = current_tasks()
    approved = owner.locator("form[data-form=plan] input[type=checkbox]")
    approved.check()
    click(owner, "Suggest tasks")
    owner.locator("dialog input[type=checkbox]").check()
    click(owner, "Use one AI request")
    expect(owner.locator("dialog [name=answer]")).to_have_value(
        "Practice suggestion. Review before use. "
        + "Summer workshop guide\n\nRequest: We have 24 participants and four lamps. Show <div> as literal text.\n\n"
        "Success: Include steps for the lighting, seating and aisle inspection.\n\n"
        "Scope: We have 24 participants and four lamps. Show <div> as literal text."
    )
    fill(owner, "answer", "Check the aisle\nConfirm the seat count")
    click(owner, "Replace proposed tasks")
    expect(owner.locator(".task-item")).to_have_count(2)
    expect(approved).not_to_be_checked()
    click(owner, "Undo suggestion")
    assert previous_tasks == current_tasks()
    expect(approved).not_to_be_checked()
    approved.check()
    click(owner, "Remove task")
    expect(approved).not_to_be_checked()
    click(owner, "Remove task")
    fill(owner, "due", "2099-10-12")
    fill(owner, "label", "Verify the floor plan and write up the checklist.")
    owner.locator("select[name=role]").select_option("maker")
    owner.locator("form[data-form=plan] input[type=checkbox]").check()
    click(owner, "Approve plan and start")
    click(worker, "Refresh")
    worker.get_by_text("Record result", exact=True).click()
    box.inspect(worker, "task")
    fill(
        worker,
        "result",
        "The seating plan has three rows of eight chairs. Four lamps are shown.",
    )
    fill(worker, "minutes", "22")
    click(worker, "Save task result")
    text = "Set out 24 chairs, check the four lamps, then walk the central aisle."
    fill(worker, "text", text)
    fill(worker, "sources", "Summer workshop seating plan")
    fill(worker, "limits", "The number of spare lamps is unknown.")
    click(worker, "Save draft")
    box.inspect(worker, "draft")
    worker.locator("form[data-form=submit] input").check()
    click(worker, "Submit for review")
    click(reviewer, "Refresh")
    expect(reviewer.locator("#current-decision")).to_contain_text("Does this version meet")
    click(reviewer, "Show me where")
    expect(reviewer.locator("[data-submitted]")).to_be_focused()
    box.inspect(reviewer, "review")
    decision(
        reviewer,
        "Return for changes",
        "Include a second check after the room is filled.",
    )
    click(worker, "Refresh")
    fill(worker, "text", text + " Repeat the check when everyone is seated.")
    click(worker, "Save draft")
    worker.locator("form[data-form=submit] input").check()
    click(worker, "Submit for review")
    click(reviewer, "Refresh")
    decision(
        reviewer, "Approve this version", "The guide is clear and matches the plan."
    )
    click(owner, "Refresh")
    click(owner, "Share in customer workspace")
    click(owner, "Share handover")
    click(client, "Refresh")
    expect(client.locator("#current-decision")).to_contain_text("Is the work complete?")
    click(client, "Show me where")
    expect(client.locator(".printable")).to_be_focused()
    box.inspect(client, "handover")
    if box.browser.browser_type.name == "chromium":
        client.emulate_media(media="print")
        expect(client.locator(".printable h2.print-only")).to_be_visible()
        expect(client.locator(".sidebar")).not_to_be_visible()
        expect(client.get_by_text("Download record")).not_to_be_visible()
        pdf = client.pdf(format="A4", prefer_css_page_size=True)
        assert pdf.startswith(b"%PDF") and len(pdf) > 10000
        if box.images:
            (box.images / "handover-test.pdf").write_bytes(pdf)
        client.emulate_media(media="screen")
    expect(
        client.get_by_text("The guide is clear and matches the plan.")
    ).to_have_count(0)
    decision(client, "Accept handover", "This covers the agreed steps.")
    with client.expect_download() as result:
        click(client, "Download record")
    original = result.value.path().read_bytes()
    record = json.loads(original)
    assert record["handover"]["status"] == "accepted"
    assert record["handover"]["version"] == 2
    assert "seats" not in record["handover"]
    compare_handover(box, client, original, "Exact match", inspect=True)
    changed = json.loads(original)
    changed["handover"]["work"]["text"] = "local edit only"
    changed["checksum"] = hashlib.sha256(
        json.dumps(changed["handover"], ensure_ascii=False, separators=(",", ":")).encode()
    ).hexdigest()
    compare_handover(box, client, json.dumps(changed, ensure_ascii=False, indent=2).encode(), "The copies differ")
    compare_handover(box, client, original + b" ", "The copies differ")
    click(owner, "History")
    box.inspect(owner, "history")
    click(owner, "Save private copy")
    with owner.expect_download() as result:
        click(owner, "Save private file")
    archive = json.loads(result.value.path().read_text())
    assert archive["archive"]["job"]["minutes"] == 22
    assert "token_hash" not in json.dumps(archive)
    read_offline(box, archive, record)
    click(owner, "All jobs")
    box.inspect(owner, "jobs")
    owner.locator("#search").fill("summer")
    owner.locator(".row").click()
    decision(owner, "Reopen work", "Customer changed the number of chairs.")
    compare_handover(box, client, original, None)
    click(client, "Refresh")
    expect(client.get_by_text("Download record")).to_have_count(0)
    click(owner, "Access")
    click(owner, "Remove access")
    click(owner, "Remove access")
    click(client, "Refresh")
    expect(client.get_by_text("One-time access code")).to_be_visible()
    click(owner, "Job")
    decision(owner, "Stop job", "End of this private test.")
    click(owner, "Erase stopped job")
    fill(owner, "confirm", owner.url.split("#")[1])
    click(owner, "Erase stopped job")
    expect(owner.get_by_role("heading", name="Work overview")).to_be_visible()
    signup_practice(box, owner)
    click(owner, "Company settings")
    box.inspect(owner, "settings")
    click(owner, "Remove this empty company")
    fill(owner, "confirm", "Birch Studio")
    click(owner, "Remove empty company")
    click(owner, "Sign out")
    expect(owner.get_by_text("One-time access code")).to_be_visible()


def preparation(box):
    assert box.call(command="prepare")["closed"]
    owner = box.page()
    owner.goto(WEB + "/")
    expect(owner.get_by_role("heading", name="Customer access is closed")).to_be_visible()
    expect(owner.locator("input,form")).to_have_count(0)
    box.inspect(owner,"closed")
    box.owner(owner)
    fill(owner,"name","Invented studio")
    fill(owner,"goal","Keep sample work separate and collect no customer records.")
    click(owner,"Create company")
    box.inspect(owner, "owner-tools")
    for name in ("decisions", "observer", "monthly"):
        with owner.expect_download() as download:
            owner.locator(f'[data-do="owner-tool"][data-value="{name}"]').click()
        assert download.value.suggested_filename == f"Lazynext-{name}.html"
        assert download.value.path().read_bytes() == (ROOT / f"workspace/public/{name}.txt").read_bytes()
    click(owner,"Prepare for an agency")
    expect(owner.get_by_role("heading",name="Your first agency")).to_be_visible()
    assert owner.url == WEB + "/#first-agency"
    owner.reload()
    expect(owner.locator("#prep-count")).to_contain_text("0 of 5")
    traffic = []
    def watch(request):
        if request.url.startswith(WEB + "/api/"):
            traffic.append(request.method)
    owner.on("request",watch)
    click(owner,"Use an example")
    expect(owner.locator("#brief-result")).to_contain_text("2 email-only forms")
    box.inspect(owner,"first-agency")
    owner.locator("#brief-ref").fill("LN-R3-1111")
    expect(owner.locator("#brief-result")).to_contain_text("Possible fit")
    for item in owner.locator("[data-gate]").all():
        item.check()
    expect(owner.locator("#prep-count")).to_contain_text("5 of 5 marked checked. Customer access remains closed.")
    with owner.expect_download() as file:
        click(owner,"Save private checklist")
    text = file.value.path().read_text()
    assert "LN-R3-1111" in text and "Access remains closed" in text and "Invented studio" not in text
    assert text.count("[Marked checked]") == 5
    assert "saved test address match the one typed" in text and "swapped address" in text
    owner.locator("#brief-ref").fill("<example>")
    with owner.expect_download() as file:
        click(owner,"Save private checklist")
    text = file.value.path().read_text()
    assert "<example>" not in text and "No planning reference" in text
    click(owner,"Clear choices")
    expect(owner.locator("#prep-count")).to_contain_text("0 of 5")
    owner.remove_listener("request",watch)
    assert not traffic
    click(owner,"Back")
    click(owner,"New request")
    expect(owner.locator('[data-do="blank"]')).to_have_count(0)
    click(owner,"Fill in example")
    expect(owner.locator('[name="kind"]')).to_have_value("signup")
    box.inspect(owner,"practice-example")
    click(owner,"Save request")
    expect(owner.get_by_role("heading",name="Plan the work")).to_be_visible()
    assert owner.locator('select[name="role"] option[value="maker"]').count() == 0
    click(owner,"All jobs")
    expect(owner.locator("#next-decision")).to_contain_text("Next decision")
    first = owner.url
    click(owner,"New request")
    click(owner,"Fill in example")
    fill(owner,"title","A second practice request")
    click(owner,"Save request")
    second = owner.url
    click(owner,"All jobs")
    expect(owner.locator("#next-decision")).to_contain_text("1 of 2")
    click(owner,"Show another")
    expect(owner.locator("#next-decision")).to_contain_text("2 of 2")
    expect(owner.locator("#next-job")).to_be_focused()
    box.inspect(owner,"decisions")
    click(owner, "Set aside for 15 min")
    expect(owner.locator("#next-decision")).to_contain_text("1 set aside")
    click(owner, "Set aside for 15 min")
    expect(owner.locator("#next-decision")).to_contain_text("No other suggestions")
    expect(owner.locator("#rows")).to_contain_text("A second practice request")
    box.inspect(owner,"deferred")
    click(owner, "Bring back now")
    expect(owner.locator("#next-decision")).to_contain_text("1 of 2")
    click(owner, "Show another")
    assert owner.url == first
    click(owner,"Open the job")
    expect(owner).to_have_url(second)
    click(owner,"Access")
    expect(owner.locator('[data-do="invite"],[data-do="replace"]')).to_have_count(0)
    expect(owner.locator("main")).to_contain_text("New codes and guest access are closed")
    box.inspect(owner,"closed-access")
    click(owner, "All jobs")
    click(owner, "New request")
    reference = owner.locator("#practice-reference")
    reference.fill("LAB-PY-PY")
    click(owner, "Draft from topics")
    expect(owner.locator("#error")).to_contain_text("Use the LAB code")
    expect(owner.locator("input[name=title]")).to_have_value("")
    reference.fill("lab-py-rf-ai")
    click(owner, "Draft from topics")
    expect(owner.locator("input[name=title]")).to_have_value("Practice · Payment, Refund, AI spending")
    expect(owner.locator("[name=kind]")).to_have_value("document")
    expect(owner.locator("[name=request]")).to_have_value(re.compile("^LAB-PY-RF-AI"))
    click(owner, "Save request")
    expect(owner.locator(".task-item")).to_have_count(5)
    expect(owner.locator("[name=label]").nth(1)).to_have_value(re.compile("capture and ledger"))
    expect(owner.locator("[name=label]").nth(2)).to_have_value(re.compile("refund"))
    expect(owner.locator("[name=label]").nth(3)).to_have_value(re.compile("total cost"))
    fill(owner, "due", "2099-10-12")
    owner.locator("form[data-form=plan] input[type=checkbox]").check()
    click(owner, "Approve plan and start")
    expect(owner.locator("main")).to_contain_text("0 / 5 complete")
    expect(owner.locator("main")).to_contain_text("refund and actual credit")
    studio_transfer(box,owner)
    click(owner,"Sign out")
    expect(owner.get_by_role("heading",name="Customer access is closed")).to_be_visible()
    owner.context.close()


def studio_transfer(box, owner):
    # Use the dashboard's own serializer. No private file or credentials cross
    # the boundary. The new request stays editable until a separate save.
    payload = subprocess.check_output(
        ["node","--input-type=module","-e",
         "import {workspaceBrief,example} from './dashboard/lib/studio.ts';process.stdout.write(workspaceBrief(example));"],
        cwd=ROOT,
    )
    click(owner,"All jobs")
    click(owner,"New request")
    picker=owner.locator("#studio-request")
    watch=[]
    def trace(request):
        if request.url.startswith(WEB+"/api/"):
            watch.append(request.method)
    owner.on("request",trace)
    for data in [{**json.loads(payload),"approved":True},
                 {"format":"ln-studio-request/1","brief":{**json.loads(payload)["brief"],"title":"test@invalid.example"}}]:
        picker.set_input_files({"name":"wrong.json","mimeType":"application/json","buffer":json.dumps(data).encode()})
        expect(owner.get_by_text("Choose a Studio request",exact=False)).to_be_visible()
        expect(owner.locator('input[name="title"]')).to_have_value("")
    picker.set_input_files({"name":"request.json","mimeType":"application/json","buffer":payload})
    expect(owner.locator('input[name="title"]')).to_have_value("Practice · Field Notes")
    expect(owner.locator('[name="kind"]')).to_have_value("change")
    owner.remove_listener("request",trace)
    assert not watch
    click(owner,"Save request")
    expect(owner.get_by_text("Practice · Field Notes",exact=True).first).to_be_visible()
    expect(owner.locator("form[data-form=plan] input[type=checkbox]")).not_to_be_checked()
    click(owner,"Company settings")
    click(owner,"Export company work")
    with owner.expect_download() as f:
        click(owner,"Save company file")
    data=f.value.path().read_bytes()
    export=json.loads(data)
    assert "access" not in export and "token" not in export
    assert any(j["brief"]["title"]=="Practice · Field Notes" for j in export["archive"]["records"])
    totals=json.loads(subprocess.check_output(
        ["node","--input-type=module","-e",
         "import fs from 'node:fs';import {companyFigures} from './dashboard/lib/studio.ts';"
         "console.log(JSON.stringify(await companyFigures(fs.readFileSync(0,'utf8'))));"],
        input=data,cwd=ROOT,
    ))
    assert totals["jobs"]==len(export["archive"]["records"])
    assert totals["stages"]["planning"]>=1
    box.inspect(owner,"studio-company-export")
    click(owner,"Back to jobs")
    click(owner,"Run daily review")
    expect(owner.locator("#day-results")).to_contain_text("open jobs")
    owner.locator("#day-results summary").first.click()
    expect(owner.locator("#day-results")).to_contain_text("Practice · Field Notes")
    box.inspect(owner,"daily-board")
    click(owner,"Follow while open")
    click(owner,"Pause automatic reviews")
    expect(owner.get_by_role("button",name="Follow while open")).to_be_visible()
    click(owner,"New request")
    owner.locator("#owner-goal").fill("Can we check this signup and a missing email? Use a made-up workshop.")
    methods=[]
    def local(request):
        if request.url.startswith(WEB+"/api/"):
            methods.append(request.method)
    owner.on("request",local)
    click(owner,"Suggest a task list")
    expect(owner.locator("#goal-plan li")).to_have_count(4)
    expect(owner.locator("[name=title]")).to_have_value("")
    click(owner,"Clear suggestion")
    expect(owner.locator("#goal-plan li")).to_have_count(0)
    click(owner,"Suggest a task list")
    click(owner,"Use this suggestion")
    expect(owner.locator("[name=request]")).to_have_value(re.compile("^LAB-SU-"))
    assert "workshop" not in owner.locator("[name=request]").input_value()
    owner.remove_listener("request",local)
    assert not methods
    click(owner,"Save request")
    expect(owner.locator(".task-item")).to_have_count(4)
    expect(owner.locator("form[data-form=plan] input[type=checkbox]")).not_to_be_checked()


def authorized_example(box):
    # This dedicated hostname only exists inside this test. Browser routes go
    # through the fixture pipe, and all other connections cause failure.
    owner = box.page()
    box.owner(owner)
    expect(owner.locator("main")).to_contain_text("Separate agency workspace")
    expect(owner.locator('[data-do="owner-tool"]')).to_have_count(0)
    expect(owner.locator('[data-do="create-company"]')).to_have_count(0)
    click(owner, "New request")
    expect(owner.locator('[name="kind"] option')).to_have_count(1)
    expect(owner.locator('[name="kind"]')).to_have_value("pilot")
    click(owner, "Open a blank job")
    click(owner, "Create customer code")
    expect(owner.locator("#access-code")).to_have_count(0)
    fill(owner, "recipient", "visitor-1")
    click(owner, "Create one-time code")
    expect(owner.locator("#access-code")).to_have_count(0)
    owner.locator("dialog input[type=checkbox]").check()
    box.inspect(owner,"confirm-agency-role")
    click(owner, "Create one-time code")
    code = owner.locator("#access-code").input_value()
    expect(owner.locator("dialog")).to_contain_text(urlsplit(box.web).netloc)
    expect(owner.locator("dialog")).to_contain_text("15 minutes")
    click(owner, "Close")
    guest = box.page(390)
    guest.goto(box.web + "/")
    fill(guest, "code", code)
    click(guest, "Open job")
    expect(guest.locator('[name="kind"]')).to_have_value("pilot")
    expect(guest.locator('[name="kind"] option')).to_have_count(1)
    assert "visitor-1" not in guest.content()
    assert code not in guest.url
    fill(guest, "title", "Sample review")
    fill(guest, "request", "Review the newsletter signup on our invented example.")
    fill(guest, "success", "One test record appears at each size.")
    click(guest, "Submit request")
    expect(guest.locator("main")).to_contain_text("Request received")
    box.inspect(guest, "example-customer")
    click(owner, "Refresh")
    click(owner, "Job")
    expect(owner.locator("main")).to_contain_text("Sample review")
    expect(owner.locator('[data-do="assistant"]')).to_have_count(0)
    box.inspect(owner, "example-plan")
    click(owner, "Access")
    click(owner, "Create reviewer code")
    fill(owner, "recipient", "VISITOR-1")
    owner.locator("dialog input[type=checkbox]").check()
    click(owner, "Create one-time code")
    expect(owner.locator('dialog [role="alert"]')).to_contain_text("different verified person")
    expect(owner.locator("#access-code")).to_have_count(0)
    click(owner,"Close")
    click(owner,"Remove access")
    click(owner,"Remove access")
    click(guest,"Refresh")
    expect(guest.locator('[name="code"]')).to_be_visible()
    assert "Sample review" not in guest.content()
    guest.context.close()
    owner.context.close()


def main():
    args = argparse.ArgumentParser()
    args.add_argument(
        "--engine", choices=["chromium", "firefox", "webkit"], default="chromium"
    )
    args.add_argument("--images", type=Path)
    args.add_argument("--audit", action="store_true")
    opts = args.parse_args()
    with fixture(opts.engine, opts.images, opts.audit) as box:
        exercise(box, setup(box))
        preparation(box)
    with fixture(opts.engine, opts.images, opts.audit, agency=True) as box:
        authorized_example(box)


if __name__ == "__main__":
    main()
