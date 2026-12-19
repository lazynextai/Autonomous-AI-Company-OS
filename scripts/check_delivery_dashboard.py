"""Browser test of a built dashboard using only loopback services and disposable credentials."""

from __future__ import annotations

import argparse
import hashlib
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


def run(images: Path | None = None):
    if images:
        images.mkdir(exist_ok=True, parents=True)
    with fixture() as f, dashboard(f) as (url, owner), sync_playwright() as api:
        browser = launch(api)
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
        assert page.get_by_role("link", name="Existing member sign-in").get_attribute("href") == "/login"
        page.goto(url + "/login")
        assert not page.locator('a[href="/signup"]').count()
        assert page.get_by_role("button", name="Sign in", exact=True).count() == 1
        for example in ({}, {"email": "example@example.invalid", "password": "invented-test-only"}):
            closed = context.request.post(url + "/api/auth", data={"action": "signup", **example})
            assert closed.status == 403 and "New accounts are closed" in closed.json()["error"]
            assert not closed.headers.get("set-cookie")
        print("PASS · Existing sign-in stays available. Old registration links and requests stay closed.")
        path = url + "/api/delivery"
        assert context.request.get(path + "?view=board").status == 401
        assert context.request.post(url + "/api/workspace").status == 401
        start = context.request.get(url + "/workspace", max_redirects=0)
        assert start.status == 307 and start.headers["location"].endswith("/login?next=workspace")
        context.add_cookies(
            [{"name": "lazynext_session", "value": owner, "url": url, "httpOnly": True}]
        )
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
