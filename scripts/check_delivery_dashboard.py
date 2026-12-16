"""Browser test of a built dashboard using only loopback services and disposable credentials."""

from __future__ import annotations

import argparse
import json
import os
import secrets
import socket
import subprocess
import time
from contextlib import contextmanager
from pathlib import Path

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

from verification.browser import launch, run_browser
from verification.fixtures import ROOT, fixture
from verification.receipts import observe
from verification.report import decision, verify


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
        path = url + "/api/delivery"
        assert context.request.get(path + "?view=board").status == 401
        context.add_cookies(
            [{"name": "lazynext_session", "value": owner, "url": url, "httpOnly": True}]
        )
        assert context.request.get(path + "?view=jobs&id=WEB-41").status == 400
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
