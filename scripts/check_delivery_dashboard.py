"""Browser test of a built dashboard using only loopback services and disposable credentials."""

from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
import secrets
import socket
import subprocess
import time
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

from verification.browser import launch, run_browser
from verification.fixtures import ROOT, fixture
from verification.receipts import observe
from verification.report import decision, verify

EXAMPLE_REQUESTS = {str(uuid4()): "request", str(uuid4()): "certificate"}


@contextmanager
def dashboard(f, *, connected=True):
    if not (ROOT / "dashboard/.next/BUILD_ID").exists():
        raise SystemExit(
            "Run npm run build --prefix dashboard before checking the local dashboard."
        )
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    owner = secrets.token_hex(32)
    env = {
        k: v
        for k, v in os.environ.items()
        if k in {"PATH", "HOME", "TMPDIR", "TMP", "TEMP", "SystemRoot"}
    }
    env.update(
        NEXT_TELEMETRY_DISABLED="1",
        DASHBOARD_SESSION_TOKEN=owner,
        DASHBOARD_PASSPHRASE="disposable fixture only",
        DELIVERY_MODE="fixture",
        DELIVERY_API_URL=f.control,
        SIGN_REPLACEMENT_GRANTS=json.dumps({
            hashlib.sha256(pid.encode()).hexdigest(): {"scope": scope, "key": secrets.token_hex(32)}
            for pid, scope in EXAMPLE_REQUESTS.items()
        }),
        DELIVERY_OPERATOR_TOKEN=f.keys["operator"] if connected else "",
        CLOUDFLARE_API_TOKEN="",
        LAZYNEXT_API_KEY="",
        CLOUDFLARE_API_URL="",
    )
    with subprocess.Popen(
        [
            "node",
            "node_modules/next/dist/bin/next",
            "start",
            "--hostname",
            "127.0.0.1",
            "--port",
            str(port),
        ],
        cwd=ROOT / "dashboard",
        env=env,
        stdout=subprocess.DEVNULL,
    ) as child:
        try:
            for _ in range(180):
                if child.poll() is not None:
                    raise RuntimeError("Dashboard stopped")
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=0.1):
                        break
                except OSError:
                    time.sleep(0.1)
            yield f"http://127.0.0.1:{port}", owner
        finally:
            child.terminate()
            try:
                child.wait(timeout=6)
            except subprocess.TimeoutExpired:
                child.kill()


def check_campaigns(browser, url, owner, images=None):
    """Keep the dashboard and every request on loopback, including a lost reply."""
    context = browser.new_context(viewport={"width": 390, "height": 844})
    context.add_init_script(
        """localStorage.setItem('lz_onboarded','1');sessionStorage.setItem('lz_splashed','1')"""
    )
    context.add_cookies(
        [{"name": "lazynext_session", "value": owner, "url": url, "httpOnly": True}]
    )
    page = context.new_page()
    errors, requests, confirmations = [], [], []
    page.on("pageerror", lambda e: errors.append(e.name))
    campaigns = [
        {
            "id": i, "name": "Campaign " + str(i), "status": status,
            "subject": "One local test", "created_at": "2026-01-01T00:00:00Z",
            "segment": "subscribed", "sent_count": 1 if status == "sent" else 0,
        }
        for i, status in enumerate(("draft", "sending", "sent", "unknown"), 1)
    ]

    def respond(route):
        r = route.request
        if not r.url.startswith(url + "/"):
            errors.append("unexpected external call")
            return route.abort()
        if r.url == url + "/api/query":
            rows = campaigns if "FROM email_campaigns" in r.post_data_json["sql"] else []
            return route.fulfill(json={"results": rows})
        if r.url == url + "/api/svc":
            requests.append(r.post_data_json["path"])
            campaigns[0]["status"] = "sending"
            return route.abort("failed")
        return route.continue_()

    def decision(dialog):
        confirmations.append(dialog.message)
        if len(confirmations) == 1:
            dialog.dismiss()
        else:
            dialog.accept()

    context.route("**/*", respond)
    page.on("dialog", decision)
    page.set_default_timeout(9000)
    page.goto(url + "/campaigns")
    review = page.get_by_role("button", name="Review email")
    review.first.wait_for()
    assert review.count() == 1
    for width in [320, 390, 1280]:
        page.set_viewport_size({"width": width, "height": 860})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        if images:
            page.screenshot(path=images / f"campaigns-{width}.png")
    review.click()
    assert len(confirmations) == 1 and not requests
    assert all(s in confirmations[0] for s in ["Campaign 1", "One local test", "subscribed contacts"])
    review.click()
    page.get_by_text("No reply received.", exact=False).wait_for()
    review.wait_for(state="hidden")
    assert len(confirmations) == 2
    assert requests == ["/api/v1/marketing/campaigns/1/send"]
    assert not errors, errors
    context.close()
    print("PASS · Campaign review, cancellation and interrupted delivery on a simulated inbox.")



def check_private_links(browser, url, owner, images=None):
    """Exercise the owner gate with invented records. Never follow a document link."""
    context = browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
    context.add_init_script(
        """localStorage.setItem('lz_onboarded','1');sessionStorage.setItem('lz_splashed','1')"""
    )
    endpoint = url + "/api/signatures/replacement"
    headers = {"Origin": url, "x-lazynext-confirm": "private-link"}
    example = {"id": next(iter(EXAMPLE_REQUESTS))}
    assert context.request.post(endpoint, data=example, headers=headers).status == 401
    context.add_cookies(
        [{"name": "lazynext_session", "value": owner, "url": url, "httpOnly": True}]
    )
    assert context.request.get(endpoint).status == 405
    for bad in ({"Origin": url}, {**headers, "Origin": "https://other.invalid"},
                {**headers, "Sec-Fetch-Site": "cross-site"}):
        assert context.request.post(endpoint, data=example, headers=bad).status == 403
    assert context.request.post(endpoint, data={"id": str(uuid4())}, headers=headers).status == 404
    assert context.request.post(endpoint, data={**example, "send": True}, headers=headers).status == 400
    assert context.request.post(endpoint, data={"id": "a" * 600}, headers=headers).status == 413
    rows = [
        {"public_id": pid, "status": "completed" if scope == "certificate" else "viewed",
         "title": "Practice " + scope, "legacy": 1, "created_at": 1735689600000,
         "signer_email": "local@example.invalid"}
        for pid, scope in EXAMPLE_REQUESTS.items()
    ]
    page = context.new_page()
    page.set_default_timeout(8000)
    errors, calls = [], []
    page.on("pageerror", lambda exc: errors.append(exc.name))

    def respond(route):
        req = route.request
        if not req.url.startswith(url + "/"):
            errors.append("unexpected external call")
            return route.abort()
        if req.url == endpoint:
            assert "referer" not in req.headers
            calls.append(req.post_data_json["id"])
            return route.continue_()
        if req.url == url + "/api/query":
            sql = req.post_data_json["sql"]
            return route.fulfill(json={"results": rows if "FROM sign_requests" in sql else []})
        if req.url == url + "/api/svc":
            assert req.post_data_json["method"] == "GET"
            return route.fulfill(json={"connected": False})
        return route.continue_()

    context.route("**/*", respond)
    loaded = page.goto(url + "/signatures")
    assert loaded.ok and loaded.headers["referrer-policy"] == "no-referrer"
    buttons = page.get_by_role("button", name="Get private link")
    buttons.first.wait_for()
    assert buttons.count() == 2 and not calls
    assert not page.get_by_role("button", name="Remind").count()
    for pid, scope in EXAMPLE_REQUESTS.items():
        with page.expect_response(endpoint) as reply:
            buttons.first.click()
        assert reply.value.ok and "no-store" in reply.value.headers["cache-control"]
        assert reply.value.headers["referrer-policy"] == "no-referrer"
        label = "Review document" if scope == "request" else "Open certificate"
        link = page.get_by_role("link", name=label, exact=True)
        link.wait_for()
        suffix = "/certificate" if scope == "certificate" else ""
        assert link.get_attribute("href").startswith(f"https://ai-company.lazynext.com/sign/{pid}{suffix}?t=r1.")
        assert link.get_attribute("referrerpolicy") == "no-referrer"
        assert "noreferrer" in link.get_attribute("rel")
    for width in (320, 390, 1280):
        page.set_viewport_size({"width": width, "height": 900})
        page.evaluate("() => document.fonts.ready")
        page.evaluate("window.scrollTo({behavior: 'instant', top: 0})")
        page.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
        assert page.evaluate("""() => {
            const title = document.querySelector('h1'), box = title.getBoundingClientRect();
            return document.elementFromPoint(box.x + 4, box.y + 4)?.closest('h1') === title;
        }""")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        if images:
            page.screenshot(path=str(images / f"private-access-{width}.png"), full_page=True)
    assert calls == list(EXAMPLE_REQUESTS) and not errors
    assert page.evaluate("!JSON.stringify([localStorage,sessionStorage]).includes('?t=r1.')")
    page.reload()
    buttons.first.wait_for()
    assert buttons.count() == 2 and calls == list(EXAMPLE_REQUESTS) and not errors
    context.close()
    print("PASS · Only the owner can request temporary links. No previews, email or external connections.")


def check_offering(browser, url, owner, images=None):
    """A companion maintenance row cannot select or publish the company product."""
    from verification.benchmark import AXE
    # The browser job uses Playwright alone. Read the shared copy without
    # importing the separate background workers and their dependencies.
    offer = json.loads((ROOT / "core/operations/offering.json").read_text(encoding="utf-8"))

    ctx = browser.new_context(service_workers="block", reduced_motion="reduce")
    ctx.add_init_script("localStorage.setItem('lz_onboarded','1');sessionStorage.setItem('lz_splashed','1')")
    ctx.add_cookies([{"name": "lazynext_session", "value": owner, "url": url, "httpOnly": True}])
    page = ctx.new_page()
    page.set_default_timeout(9000)
    errors = []
    page.on("pageerror", lambda e: errors.append(e.name))

    def route(r):
        req = r.request
        if req.url == url + "/api/kv" and req.post_data_json == {"action": "get", "key": "flag:maintenance"}:
            return r.fulfill(json={"value": False})
        if req.url == url + "/api/query":
            sql = req.post_data_json["sql"]
            assert sql.startswith("SELECT ") and "SELECT *" not in sql
            rows = []
            if "company_brain" in sql:
                rows = [{"product_name": "Free example", "mission": "Obsolete offering",
                         "live_urls": {"site": "https://retired.invalid"}, "metrics": "{}"}]
            return r.fulfill(json={"results": rows})
        if req.method == "GET" and req.url.startswith(url + "/") and "/api/" not in req.url:
            return r.continue_()
        errors.append("unexpected " + req.method)
        return r.abort()

    ctx.route("**/*", route)
    for path in ("/products", "/", "/brain"):
        page.goto(url + path)
        main = page.locator("main")
        main.get_by_text(offer["name"], exact=True).wait_for()
        assert offer["mission"] in main.inner_text()
        if path == "/products":
            assert "$450" in main.inner_text() and "Customer access is closed" in main.inner_text()
            for link in ["/workspace", "/delivery", "/analytics", "https://lazynext.com/handover",
                 "https://lazynext.com/handover#address-check"]:
                assert main.locator(f'a[href="{link}"]').count() == 1
            assert main.locator("button").count() == 0
        if path == "/":
            main.get_by_text("Unknown", exact=True).first.wait_for()
            assert "100%" not in main.inner_text()
        if path == "/brain":
            main.get_by_text("Internal records for Free example", exact=False).wait_for()
        assert "Obsolete offering" not in main.inner_text()
        assert not page.locator("a[href*=retired]").count()
        page.evaluate(AXE.read_text() + "\n;void 0;")
        for width in (320, 390, 768, 1440):
            page.set_viewport_size({"width": width, "height": 920})
            for theme in ("dark", "light"):
                page.evaluate("v=>document.documentElement.dataset.theme=v", theme)
                page.wait_for_timeout(260)
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"), (width, theme, path)
                violations = page.evaluate("""async () => (await axe.run(document.querySelector('main'))).violations.map(
                 v => [v.id, v.nodes.slice(0, 3).map(n=>n.target)])""")
                if violations:
                    errors.append([path, width, theme, violations])
                if images and width in (390, 1440):
                    name = path.strip("/") or "overview"
                    page.screenshot(path=images / f"{name}-{width}-{theme}.png", full_page=True)
    ctx.close()
    assert not errors, errors[:4]
    print("PASS · Current product, separate operating data and 24 accessibility checks.")


def check_analytics(browser, url, owner, images=None):
    from datetime import date
    from verification.benchmark import AXE
    from verification.study.analysis import analyze
    from verification.study.schema import empty
    from verification.study.summary import owner_summary

    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script("localStorage.setItem('lz_onboarded','1');sessionStorage.setItem('lz_splashed','1')")
    ctx.add_cookies([{"name": "lazynext_session", "value": owner, "url": url, "httpOnly": True}])
    page = ctx.new_page()
    page.set_default_timeout(6000)
    leaked, errors = [], []
    page.on("pageerror", lambda e: errors.append(e.name))

    def route(r):
        request = r.request
        raw = request.url + (request.post_data or "") + str(request.headers)
        if not request.url.startswith(url + "/") or any(
            s in raw for s in ("lazynext-agency-summary", "owner-example", "private-extra", "2024-03-03")
        ):
            leaked.append(request.method)
            return r.abort()
        if request.url == url + "/api/kv" and request.post_data_json == {"action": "get", "key": "flag:maintenance"}:
            return r.fulfill(json={"value": False})
        if request.url == url + "/api/query":
            assert request.post_data_json["sql"].startswith("SELECT ")
            rows = []
            if "AS series" in request.post_data_json["sql"]:
                rows = [
                    {"series": "day", "label": "2026-11-01", "value": 12},
                    {"series": "status", "label": "escalated", "value": 4},
                    {"series": "status", "label": "completed", "value": 8},
                    {"series": "score", "label": "1", "value": 96},
                    {"series": "score", "label": "2", "value": 72},
                ]
            return r.fulfill(json={"results": rows})
        if request.method != "GET":
            leaked.append(request.method)
            return r.abort()
        return r.continue_()

    ctx.route("**/*", route)
    page.goto(url + "/analytics")
    main = page.locator("main")
    main.get_by_text("Status totals", exact=True).click()
    main.get_by_text("escalated · 4", exact=True).wait_for()
    summary = owner_summary(analyze(empty("2024-03-01"), date(2024, 3, 3)))
    picker = main.locator("input[type=file]")
    def open_file(data):
        picker.set_input_files({"name": "owner-example.json", "mimeType": "application/json",
                                "buffer": json.dumps(data).encode()})
    open_file(summary)
    main.get_by_text("Study entries · Verify privately").wait_for()
    assert "2024-03-03" in main.inner_text()
    assert "What remained in February 2024?" in main.inner_text()
    assert "Reconcile the last full month" in main.inner_text()
    for data in [dict(summary, memo="private-extra"), dict(summary, renewed=10),
                 dict(summary, purpose="training", comparison="review"), {"tables": ["x" * 3000]}]:
        open_file(data)
        main.get_by_role("alert").wait_for()
        assert "private-extra" not in main.inner_text() and "2024-03-03" not in main.inner_text()
    main.get_by_role("button", name="Try invented numbers").click()
    main.get_by_text("Practice only · Invented results").wait_for()
    assert "What remained in November 2026?" in main.inner_text()
    assert "$202.50" in main.inner_text() and "by 40 minutes" in main.inner_text()
    page.evaluate(AXE.read_text() + "\n;void 0;")
    for width in (320, 390, 768, 1440):
        page.set_viewport_size({"width": width, "height": 920})
        for theme in ("dark", "light"):
            page.evaluate("v=>document.documentElement.dataset.theme=v", theme)
            page.wait_for_timeout(280)
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"), (width, theme)
            assert main.locator(".recharts-surface").count() >= 3
            violations = page.evaluate("""async () => (await axe.run(document.querySelector('main'))).violations.map(
             v => [v.id, v.nodes.slice(0, 3).map(n=>n.target)])""")
            if violations:
                errors.append([width, theme, violations])
            if images and width in (390, 1440):
                page.screenshot(path=images / f"evidence-{width}-{theme}.png")
    main.get_by_role("button", name="Clear", exact=True).click()
    main.get_by_text("No summary open.", exact=False).wait_for()
    assert "Invented results" not in main.inner_text()
    open_file(summary)
    main.get_by_text("Study entries · Verify privately").wait_for()
    page.reload()
    main.get_by_text("No summary open.", exact=False).wait_for()
    assert "2024-03-03" not in page.evaluate("JSON.stringify([localStorage,sessionStorage])")
    ctx.close()
    assert not leaked and not errors, (leaked, errors[:2])
    print("PASS · Local summary, missing results, practice, private file rejection, clearing, totals and 8 accessibility checks.")


def check_owner_only(browser, url, owner, images):
    """Use the local fixture's disposable secret to model a previously valid member session."""
    ctx = browser.new_context(viewport={"width": 360, "height": 800}, service_workers="block")
    token = secrets.token_hex(24)
    signature = hmac.new(owner.encode(), token.encode(), "sha256").hexdigest()
    ctx.add_cookies([{"name": "lz_user_session", "value": token + "." + signature,
                      "url": url, "httpOnly": True}])
    for path in ["/", "/delivery", "/workspace", "/analytics", "/agents", "/governance"]:
        denied = ctx.request.get(url + path, max_redirects=0)
        target = "/login?next=workspace" if path == "/workspace" else "/login"
        assert denied.status == 307 and denied.headers["location"].endswith(target), path
        assert "noindex" in denied.headers["x-robots-tag"]
        assert "no-store" in denied.headers["cache-control"]
    for endpoint in ["/api/workspace", "/api/query", "/api/logout"]:
        denied = ctx.request.post(url + endpoint)
        assert denied.status == 401 and "no-store" in denied.headers["cache-control"]
    assert ctx.request.get(url + "/api/delivery?view=board").status == 401

    # These fixtures cannot reach company services. A matching passphrase
    # without a working phone check must never establish an owner session.
    unavailable = ctx.request.post(url + "/api/login", data={"passphrase": "disposable fixture only"})
    assert unavailable.status == 503 and not unavailable.headers.get("set-cookie")
    assert "no-store" in unavailable.headers["cache-control"]
    assert ctx.request.get(url + "/workspace", max_redirects=0).status == 307

    page = ctx.new_page()
    page.set_default_timeout(8000)
    unexpected, logins = [], []

    def intercept(route):
        req = route.request
        if req.url == url + "/api/login" and req.method == "POST":
            logins.append(req.post_data_json)
            if len(logins) == 1:
                return route.fulfill(json={"totp": True})
            return route.fulfill(status=401, json={"error": "Test code rejected"})
        if not req.url.startswith(url + "/") or req.method != "GET" or "/api/" in req.url:
            unexpected.append(req.method)
            return route.abort()
        return route.continue_()

    ctx.route("**/*", intercept)
    for path in ["/forgot", "/reset#token=example", "/verify#token=example"]:
        response = page.goto(url + path)
        assert response.status == 200 and "noindex" in response.headers["x-robots-tag"]
        page.get_by_role("heading", name="Member access is paused.").wait_for()
        assert not page.locator("form, input, button").count()
        assert page.get_by_role("link", name="Owner sign-in").get_attribute("href") == "/login"
    if images:
        page.screenshot(path=str(images / "paused.png"))
    page.goto(url + "/login?next=workspace")
    assert not page.locator('input[type=email], a[href="/forgot"], a[href="/signup"]').count()
    page.get_by_label("Owner passphrase", exact=True).fill("invented locally")
    login = page.get_by_role("button", name="Sign in", exact=True)
    login.click()
    page.get_by_label("Authenticator code", exact=True).fill("000000")
    if images:
        page.screenshot(path=str(images / "owner-sign-in.png"))
    login.click()
    page.get_by_role("alert").filter(has_text="Test code rejected").wait_for()
    assert logins == [{"passphrase": "invented locally"}, {"passphrase": "invented locally", "code": "000000"}]
    assert not unexpected
    ctx.close()
    print("PASS · Old member sessions, recovery and confirmation stay paused. Owner sign-in still asks for a code.")


def run(images: Path | None = None):
    if images:
        images.mkdir(exist_ok=True, parents=True)
    with fixture() as f, dashboard(f) as (url, owner), sync_playwright() as api:
        browser = launch(api)
        from scripts.check_owner_tools import check_owner_tools
        check_owner_tools(browser, url, owner, images)
        check_owner_only(browser, url, owner, images)
        context = browser.new_context(viewport={"width": 1440, "height": 1000})
        context.add_init_script(
            """localStorage.setItem('lz_onboarded','1');sessionStorage.setItem('lz_splashed','1')"""
        )
        page = context.new_page()
        page.set_default_timeout(8000)
        errors = []
        page.on("pageerror", lambda e: errors.append(e.name))
        # Only this private fixture receives the request. No account can be created.
        page.goto(url + "/signup")
        page.get_by_role("heading", name="New accounts are closed.").wait_for()
        assert not page.locator("form, input").count()
        assert page.get_by_role("link", name="Try a sample review").get_attribute("href") == "https://lazynext.com/replay"
        assert page.get_by_role("link", name="Owner sign-in").get_attribute("href") == "/login"
        page.goto(url + "/login")
        assert not page.locator('a[href="/signup"]').count()
        assert page.get_by_role("button", name="Sign in", exact=True).count() == 1
        for action in ["signup", "login", "verify", "forgot", "reset"]:
            for example in ({}, {"email": "example@example.invalid", "password": "invented-test-only"}):
                closed = context.request.post(url + "/api/auth", data={"action": action, **example})
                assert closed.status == 403 and "New accounts are closed" in closed.json()["error"]
                assert "no-store" in closed.headers["cache-control"] and not closed.headers.get("set-cookie")
        print("PASS · Old registration links and all member actions stay closed.")
        path = url + "/api/delivery"
        assert context.request.get(path + "?view=board").status == 401
        assert context.request.post(url + "/api/workspace").status == 401
        start = context.request.get(url + "/workspace", max_redirects=0)
        assert start.status == 307 and start.headers["location"].endswith("/login?next=workspace")
        context.add_cookies(
            [{"name": "lazynext_session", "value": owner, "url": url, "httpOnly": True}]
        )
        # Assert the production renderer's headers, including navigation responses.
        # Public immutable assets and signed-out redirects have separate policies.
        for surface in ["/", "/workspace", "/analytics", "/delivery"]:
            for variant in [{}, {"RSC": "1"}]:
                # The framework redirects navigation requests missing the _rsc marker.
                target = url + surface + ("?_rsc" if variant else "")
                view = context.request.get(target, headers=variant, max_redirects=0)
                expected = "text/x-component" if variant else "text/html"
                assert view.headers.get("content-type", "").split(";")[0] == expected
                directives = {token.strip().lower() for token in view.headers.get("cache-control", "").split(",")}
                assert view.status == 200 and {"private", "no-store"} <= directives, (surface, directives)
                assert not any(x == "public" or x.startswith("s-maxage") for x in directives)
                assert "noindex" in view.headers["x-robots-tag"]
        print("PASS · Owner pages and navigation responses refuse shared caching.")
        for action in ("disable", "setup", "confirm"):
            held = context.request.post(url + "/api/2fa", data={"action": action})
            assert held.status == 403 and "no-store" in held.headers["cache-control"]
        assert context.request.get(path + "?view=jobs&id=WEB-41").status == 400
        assert context.request.post(url + "/api/workspace", headers={
            "Origin": "https://other.invalid", "x-workspace-action": "open"
        }).status == 403
        assert context.request.get(path + "?view=board&after=a&after=b").status == 400
        assert context.request.get(path + "?view=ticket&id=foo%2Fbar").status == 400
        bad = {
            "action": "accept",
            "revision": 1,
            "operation": secrets.token_hex(16),
            "data": {},
            "id": "WEB-41",
        }
        assert (
            context.request.post(path, data=bad, headers={"Origin": url}).status == 403
        )
        assert (
            context.request.post(
                path,
                data={**bad, "action": "cost"},
                headers={"Origin": "https://wrong.invalid"},
            ).status
            == 403
        )
        page.goto(url + "/delivery")
        main = page.get_by_role("main")

        def button(name):
            main.get_by_role("button", name=name, exact=True).click()

        def fill(**fields):
            for k, v in fields.items():
                main.locator(f'input[name="{k}"]').fill(v)

        def check_view(name):
            if not page.evaluate("typeof window.axe !== 'undefined'"):
                page.add_script_tag(
                    path=str(ROOT / "worker/node_modules/axe-core/axe.min.js")
                )
            original = page.evaluate("document.documentElement.dataset.theme || 'dark'")
            for theme in ("dark", "light"):
                page.evaluate("t => document.documentElement.dataset.theme=t", theme)
                results = page.evaluate("""async () => (await axe.run(document.querySelector('main'))).violations.map(
                    x => ({id:x.id, nodes:x.nodes.map(n=>[n.target,n.failureSummary])}))""")
                assert not results, (
                    name + " " + theme + " " + json.dumps(results)[:1100]
                )
                assert page.evaluate(
                    "document.documentElement.scrollWidth <= innerWidth"
                ), name
            page.evaluate("t => document.documentElement.dataset.theme=t", original)
            assert not errors, errors

        def screenshot(name):
            if images:
                page.screenshot(path=str(images / (name + ".png")), full_page=True)

        def wait(label):
            try:
                main.get_by_text(label, exact=True).first.wait_for(state="visible")
            except PlaywrightError:
                screenshot("error")
                alerts = page.locator('[role="alert"]').all_text_contents()
                raise AssertionError(
                    "Missing view " + label + " " + " ".join(alerts)[:160]
                ) from None

        page.goto(url + "/workspace")
        wait("Open workspace")
        assert page.locator('a[href="https://lazynext.com/handover#address-check"]').get_attribute("rel") == "noreferrer"
        wait("Prepare for first agency")
        assert page.get_by_text("Open separate agency workspace", exact=True).count() == 0
        assert page.get_by_text("Open a single job", exact=True).count() == 0
        assert context.request.post(url + "/api/workspace", headers={
            "Origin": "https://dashboard.lazynext.com", "x-workspace-action": "open-agency"
        }).status == 403
        check_view("workspace")
        page.goto(url + "/delivery#job=LN-" + "1" * 32 + "&check=LN-" + "2" * 32)
        wait("Prepare linked proposal")
        button("Prepare linked proposal")
        wait("Save proposal")
        for field, expected in {
            "id": "LN-" + "2" * 32, "task": "LN-" + "1" * 32,
            "path": "/landing", "form": "newsletter", "labels": "Email",
            "button": "Subscribe", "confirmation": "Subscribed", "maxRuns": "1", "retainDays": "1",
        }.items():
            assert main.locator(f'input[name="{field}"]').input_value() == expected
        check_view("prefilled practice proposal")
        button("Cancel")
        page.goto(url + "/delivery")
        page.reload()
        wait("New check")
        wait("Use test identifiers only. A rehearsal cannot approve a client release.")
        button("New check")
        fill(
            id="check-41",
            task="WEB-41",
            path="/landing",
            form="newsletter",
            labels="Email | Work email",
            button="Subscribe",
            confirmation="Subscribed",
        )
        check_view("scope")
        screenshot("scope")
        button("Save proposal")
        wait("Approve a release")
        fill(release=f.site.release, permission="permit-1")
        main.get_by_role("checkbox", name="I authorize one synthetic rehearsal", exact=False).check()
        button("Authorize one run")
        wait("Ready for a keyboard check")
        run_browser(f.client("browser"), "check-41", f.preview, browser)
        observe(f.client("receiver"), "check-41", f.inbox, f.site.sink_key, "qa-list")
        button("Refresh")
        wait("Ready for review")
        check_view("verified")
        screenshot("verified")
        assert main.get_by_role("button", name="Accept", exact=True).count() == 0
        fill(humanMinutes="8", directCents="15")
        button("Record costs")
        wait("Recorded cost for check-41.")
        reviewer = f.client("reviewer")
        current = reviewer.get("review", "check-41")
        decision(
            reviewer,
            "check-41",
            "accept",
            run=current["run"],
            revision=current["revision"],
            reviewer="review-1",
            reference="simulated",
        )
        button("Refresh")
        wait("Accepted")
        exported = context.request.get(path + "?view=export&id=check-41")
        assert (
            exported.status == 200
            and "attachment" in exported.headers["content-disposition"]
        )
        assert verify(exported.json())[-1]["status"] == "accepted"
        assert (
            f.keys["operator"] not in page.content()
            and f.keys["operator"] not in exported.text()
        )
        page.set_viewport_size({"width": 390, "height": 844})
        page.evaluate("document.documentElement.dataset.theme='light'")
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        check_view("mobile")
        screenshot("mobile")
        page.set_viewport_size({"width": 1440, "height": 1000})
        check_view("accepted")
        main.get_by_text("Revoke access", exact=True).click()
        fill(reference="stop")
        main.get_by_role("checkbox").last.check()
        button("Revoke this check")
        wait("Access revoked")
        main.get_by_text("Permanently erase this check").click()
        main.get_by_label("Type check-41 to confirm").fill("check-41")
        button("Erase permanently")
        wait("The active evidence for check-41 was deleted.")
        with page.expect_download(timeout=4000) as saved:
            main.get_by_role("link", name="Save deletion record").click()
        removal = json.loads(saved.value.path().read_text())
        assert removal["protocol"] == "control-erasure/1" and removal["remaining"] == 0
        assert set(removal) == {"protocol", "revokedHead", "deletedEvents", "remaining", "checkedAt"}
        assert f.client("operator").get("board")["items"] == []
        assert f.site.observed_requests == 2
        # Exercise list, board and detail against a synthetic owner-only read.
        held = {
            "task_id": "held-check",
            "agent_id": "qa_1",
            "description": "Check the signup form delivery",
            "status": "escalated",
            "attempts": 0,
            "created_at": "2026-12-14T00:00:00Z",
            "result": "deferred:review_required:journey. Verify the independent receipt.",
        }

        def task_rows(route):
            body = route.request.post_data_json
            assert body["sql"].strip().startswith("SELECT ")
            return route.fulfill(
                json={"results": [held] if "FROM task_log" in body["sql"] else []}
            )

        page.route("**/api/query", task_rows)
        page.goto(url + "/tasks")
        button("Needs review")
        wait("Form verification required")
        button("Board view")
        wait("Form verification required")
        assert (
            main.get_by_role("button", name="Needs review", exact=True).get_attribute(
                "aria-pressed"
            )
            == "true"
        )
        assert main.locator("span").filter(has_text="pending").count() == 0
        main.get_by_text(held["description"], exact=True).click()
        wait("Verify the independent receipt.")
        assert main.get_by_role("button", name="Retry").count() == 0
        assert (
            main.get_by_role("link", name="Open release checks").get_attribute("href")
            == "/delivery"
        )
        # Interpolating both colours passes through grey-on-grey even when
        # each theme passes axe on its own. Keep the switch instantaneous.
        assert main.get_by_role("link", name="Mission", exact=True).evaluate(
            """el => {
                const style = getComputedStyle(el);
                return style.transitionDuration.split(',').every(v => parseFloat(v) === 0)
                    || !style.transitionProperty.split(',').some(v =>
                        ['all', 'color', 'background', 'background-color'].includes(v.trim()));
            }"""
        ), "The task link loses contrast while switching themes"
        check_view("outcome-review")
        screenshot("outcome-review")
        check_campaigns(browser, url, owner, images)
        check_private_links(browser, url, owner, images)
        check_offering(browser, url, owner, images)
        check_analytics(browser, url, owner, images)
        with dashboard(f, connected=False) as (disabled, disabled_owner):
            context.add_cookies(
                [
                    {
                        "name": "lazynext_session",
                        "value": disabled_owner,
                        "url": disabled,
                        "httpOnly": True,
                    }
                ]
            )
            page.goto(disabled + "/delivery")
            wait("Connect an isolated pilot")
            assert main.get_by_role("button", name="New check").count() == 0
            check_view("disabled")
        assert not errors, errors
        browser.close()
        print(
            "PASS · Owner session, role boundaries, approval, independent checks, effort, sign-off, export, revocation, erasure and disabled setup."
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--images", type=Path)
    run(parser.parse_args().images)
