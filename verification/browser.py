"""Keyboard checks for one explicitly instrumented, isolated preview.

Playwright never continues a page request. We fetch only the exact approved
document, a few marked static assets and one native test POST per width. Page
text is evidence, never instructions. Run in a customer-controlled sandbox.
"""
from __future__ import annotations

import os
import re
import time
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode

from . import DISPLAY_WIDTHS, RUNNER_VERSION, STABLE_MS, WIDTHS
from .transport import Client, Stopped, checksum, code, origin, request

MAX_ASSETS = 12
MAX_KEYS = 32
MAX_SECONDS = 30
ASSET = re.compile(r"/_lazynext/assets/[a-zA-Z0-9_-]{1,90}\.(css|js|png|woff2|svg)")
ALLOWED = {"css": "text/css", "js": "text/javascript", "png": "image/png",
           "woff2": "font/woff2", "svg": "image/svg+xml"}


def launch(playwright):
    # No role credentials, cloud profiles, proxy settings or cookies in Chromium.
    env = {k: v for k, v in os.environ.items() if k in {
        "PATH", "HOME", "TMPDIR", "TEMP", "TMP", "SystemRoot", "LANG", "DISPLAY", "XDG_RUNTIME_DIR",
    }}
    executable = os.environ.get("BROWSER_EXE") or None
    if not executable and not Path(playwright.chromium.executable_path).exists():
        executable = next((path for path in (
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/usr/bin/chromium", "/usr/bin/google-chrome", "/usr/bin/chromium-browser",
        ) if Path(path).is_file()), None)
    return playwright.chromium.launch(
        headless=True, executable_path=executable, env=env,
        args=["--disable-background-networking", "--disable-sync", "--disable-extensions",
              "--disable-component-update", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"],
    )


def validate_job(job: dict, preview: str) -> None:
    if job.get("status") != "authorized" or job.get("origin") != preview:
        raise Stopped("No matching approved preview job.")
    for key in ("release", "run", "form"):
        code(job.get(key))
    if not re.fullmatch(r"/(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]*", job.get("path", "")):
        raise Stopped("Unapproved preview path.")
    if not isinstance(job.get("labels"), list) or not 1 <= len(job["labels"]) <= 3 or any(
        not isinstance(text, str) or not 1 <= len(text) <= 80
        for text in [*job["labels"], job.get("button"), job.get("confirmation")]
    ):
        raise Stopped("Missing agreed controls.")


def tab_to(page, target, deadline: float, *, before=None) -> bool:
    for _ in range(MAX_KEYS):
        if time.monotonic() >= deadline:
            return False
        page.keyboard.press("Tab")
        if before is not None and before.evaluate("(el) => document.activeElement === el"):
            return False
        if target.evaluate("(el) => document.activeElement === el"):
            return True
    return False


# Playwright's visibility test permits opacity zero and obscured controls.
# Check the focused state, after keyboard scrolling. An uncertain hit test
# cannot establish that a person perceived the intended control or status.
_VISIBILITY = Path(__file__).with_name("visual.js").read_text(encoding="utf-8")


def visibility_issue(locator, *, label: str | None = None, expected: str | None = None) -> str | None:
    return locator.evaluate(_VISIBILITY, {"label": label, "expected": expected})


def supported_controls(form) -> str | None:
    # Only the approved native pair may participate, even when a second field
    # would be omitted from the serialized request (for example an unchecked box).
    return form.evaluate("""form => {
      const items = Array.from(form.elements).filter(e => !['FIELDSET', 'OUTPUT'].includes(e.tagName));
      if (items.some(e => e.type === 'hidden')) return 'outside_scope';
      return items.length === 2 && items.filter(e => e.type === 'email').length === 1 &&
        items.filter(e => e.type === 'submit').length === 1 ? null : 'unsupported_form';
    }""")


class Probe:
    def __init__(self, job: dict, pair: dict, mode: str, reserve):
        self.job, self.pair, self.mode, self.reserve = job, pair, mode, reserve
        self.address = pair["trace"] + "@lazynext.invalid"
        self.target = "/_lazynext/submit/" + job["form"]
        self.loaded = self.pressed = self.sent = self.display_only = False
        self.main_frame = None
        self.assets = 0
        self.blocked = None
        self.started = time.monotonic()
        self.deadline = self.started + MAX_SECONDS
        self.details = {**pair, "labelIndex": None, "release": None, "fingerprint": None}

    def stop(self, signal: str) -> None:
        if self.blocked is None:
            self.blocked = signal

    def socket(self, ws) -> None:
        self.stop("outside_scope")
        ws.close()

    def handle(self, route) -> None:
        req = route.request
        job = self.job
        preview = job["origin"]
        url = req.url
        path = url[len(preview):] if url.startswith(preview + "/") else ""
        is_doc = path == job["path"] and req.method == "GET" and not self.loaded and req.resource_type == "document"
        is_submit = path == self.target and req.method == "POST" and self.pressed and self.loaded and not self.sent
        if is_submit and (req.resource_type != "document" or not req.is_navigation_request()
                          or req.frame != self.main_frame):
            self.stop("outside_scope")
            return route.abort()
        asset = ASSET.fullmatch(path) if req.method == "GET" and self.loaded else None
        try:
            if self.display_only or self.blocked or not (is_doc or is_submit or asset):
                self.stop("outside_scope")
                return route.abort()
            if time.monotonic() >= self.deadline:
                self.stop("unavailable")
                return route.abort()
            if asset:
                self.assets += 1
                if self.assets > MAX_ASSETS:
                    self.stop("outside_scope")
                    return route.abort()
            data = None
            if is_submit:
                kind = req.headers.get("content-type", "").split(";")[0].lower()
                payload = req.post_data or ""
                if (len(payload) > 256 or kind != "application/x-www-form-urlencoded"
                        or parse_qsl(payload, keep_blank_values=True) != [("email", self.address)]):
                    self.stop("outside_scope")
                    return route.abort()
                # The service checks revision, release, expiry, trace, width and
                # revocation immediately before allowing this one POST.
                self.reserve(self.pair)
                self.sent = True
                data = urlencode({"email": self.address}).encode()
            result = request(preview, self.mode, path, data=data, release=job["release"],
                             mime="application/x-www-form-urlencoded", limit=524288, timeout=4)
            headers = result.headers
            if 300 <= result.status < 400 or headers.get("x-lazynext-preview") != "sandbox":
                self.stop("outside_scope")
                return route.abort()
            if headers.get("x-lazynext-release") != job["release"]:
                self.stop("version_mismatch")
                return route.abort()
            mime = headers.get("content-type", "").split(";")[0]
            if result.status != 200 or mime != (ALLOWED[asset[1]] if asset else "text/html"):
                self.stop("unavailable")
                return route.abort()
            if is_doc:
                self.loaded = True
                self.details["release"] = job["release"]
            # Never forward cookies, redirects, authentication or refresh headers.
            safe = {k: v for k, v in headers.items() if k in ("content-type", "content-security-policy")}
            safe.update({"cache-control": "no-store", "x-content-type-options": "nosniff"})
            return route.fulfill(status=200, headers=safe, body=result.body)
        except (Stopped, UnicodeError, ValueError):
            self.stop("unavailable")
            return route.abort()

    def layouts(self, page, controls) -> str | None:
        """Resize the same document without reloading, rearming or making requests."""
        self.display_only = True
        try:
            for width in (*DISPLAY_WIDTHS, self.pair["width"]):
                page.set_viewport_size({"width": width, "height": 844})
                # Allow the layout to settle. This is a display sample, not a
                # claim about all interactions or all physical devices.
                page.wait_for_timeout(50)
                if self.blocked:
                    return self.blocked
                if page.evaluate("window.innerWidth") != width:
                    return "visibility_unknown"
                for control, options in controls:
                    if control.count() != 1 or not control.is_visible():
                        problem = "hidden_control"
                    else:
                        control.evaluate("e => e.scrollIntoView({block:'center', behavior:'instant'})")
                        problem = visibility_issue(control, **options)
                    if problem:
                        if width in DISPLAY_WIDTHS:
                            self.details["reviewWidth"] = width
                            return "layout_review"
                        return problem
            return self.blocked
        finally:
            self.display_only = False

    def observe_confirmation(self, page, message) -> str:
        """A matching first frame is insufficient. Detect late and transient reversals."""
        expected = self.job["confirmation"]
        observation = message.evaluate_handle(_VISIBILITY, {"watch": True, "expected": expected})
        try:
            end = time.monotonic() + STABLE_MS / 1000
            while True:
                if self.blocked:
                    return self.blocked
                if time.monotonic() >= self.deadline:
                    return "unavailable"
                issue = observation.evaluate("check => check(false)")
                if issue:
                    return "no_confirmation" if issue == "hidden_control" else issue
                if time.monotonic() >= end:
                    break
                # Playwright keeps servicing the route and popup guards while waiting.
                page.wait_for_timeout(80)
            issue = self.layouts(page, [(message, {"expected": expected})])
            if issue:
                return issue
            issue = observation.evaluate("check => check(true)")
            if issue or page.url != self.job["origin"] + self.target or message.count() != 1:
                return issue or "confirmation_changed"
            self.details.update(stableMs=STABLE_MS, displayWidths=list(DISPLAY_WIDTHS))
            return "confirmed"
        finally:
            observation.dispose()

    def interact(self, page, timeout_error) -> str:
        job = self.job
        self.main_frame = page.main_frame
        page.goto(job["origin"] + job["path"], wait_until="load", timeout=7000)
        if self.blocked:
            return self.blocked
        form = page.locator('form[id="' + job["form"] + '"]')
        if not form.count() or not form.first.is_visible():
            return "missing_form"
        if form.count() != 1:
            return "ambiguous"
        if (form.evaluate("(f) => f.action") != job["origin"] + self.target
                or (form.get_attribute("method") or "").lower() != "post"
                or form.get_attribute("target") not in (None, "", "_self")):
            return "wrong_form"
        # Use agreed accessible names, not generated DOM IDs or fuzzy matches.
        choices = [(i, form.get_by_role("textbox", name=name, exact=True))
                   for i, name in enumerate(job["labels"])]
        found = [(i, field) for i, field in choices if field.count()]
        if not found:
            return "missing_field"
        if len(found) != 1 or found[0][1].count() != 1:
            return "ambiguous"
        idx, field = found[0]
        if not field.is_visible() or not field.evaluate(
            """(el, name) => el.tagName === 'INPUT' && el.type === 'email' && el.name === 'email'
            && el.value === '' && Array.from(el.labels || []).some(l =>
              l.innerText.trim() === name && l.getClientRects().length > 0 &&
              getComputedStyle(l).visibility === 'visible' && getComputedStyle(l).opacity !== '0')""",
            job["labels"][idx],
        ):
            return "missing_field"
        button = form.get_by_role("button", name=job["button"], exact=True)
        if button.count() > 1:
            return "ambiguous"
        if not button.count() or not button.is_visible() or not button.evaluate(
            "el => el.type === 'submit' && !el.hasAttribute('formaction') && !el.hasAttribute('formtarget')"
        ):
            return "wrong_form"
        unsupported = supported_controls(form)
        if unsupported:
            return unsupported
        if not field.is_editable():
            return "disabled"
        if not tab_to(page, field, self.deadline, before=button):
            return "unreachable"
        visibility = visibility_issue(field) or visibility_issue(field, label=job["labels"][idx])
        if visibility:
            return visibility
        page.keyboard.type(self.address)
        if field.input_value() != self.address or not button.is_enabled():
            return "disabled"
        if not tab_to(page, button, self.deadline, before=field):
            return "unreachable"
        visibility = visibility_issue(button, expected=job["button"]) or visibility_issue(field)
        if visibility:
            return visibility
        issue = self.layouts(page, [
            (field, {"label": job["labels"][idx]}), (field, {}), (button, {"expected": job["button"]}),
        ])
        if issue:
            return issue
        # Never restore focus by script or silently refill a replaced field.
        if (not button.evaluate("el => document.activeElement === el") or not button.is_enabled()
                or field.input_value() != self.address or supported_controls(form)):
            return "visibility_unknown"
        message = page.get_by_role("status").filter(has_text=re.compile(r"^\s*" + re.escape(job["confirmation"]) + r"\s*$"))
        if message.count() and message.first.is_visible():
            return "ambiguous"
        self.details.update(labelIndex=idx, fingerprint=checksum([
            RUNNER_VERSION, job["release"], self.pair["width"], job["form"], job["labels"][idx],
            job["button"], job["confirmation"], self.target, STABLE_MS, list(DISPLAY_WIDTHS),
        ]))
        if self.blocked:
            return self.blocked
        self.pressed = True
        page.keyboard.press("Enter")
        try:
            message.first.wait_for(state="visible", timeout=2200)
        except timeout_error:
            return "no_confirmation"
        if (message.count() != 1 or not self.sent or page.url != job["origin"] + self.target):
            return "no_confirmation"
        return self.observe_confirmation(page, message)

    def check(self, browser, capture_fixture=None) -> dict[str, Any]:
        from playwright.sync_api import Error
        from playwright.sync_api import TimeoutError as BrowserTimeout

        context = browser.new_context(
            viewport={"width": self.pair["width"], "height": 844},
            service_workers="block", accept_downloads=False, permissions=[], locale="en-US",
        )
        signal = "unavailable"
        try:
            context.route("**/*", self.handle)
            context.route_web_socket("**/*", self.socket)
            page = context.new_page()
            page.set_default_timeout(2500)
            page.on("popup", lambda popup: (self.stop("outside_scope"), popup.close()))
            page.on("download", lambda _: self.stop("outside_scope"))
            signal = self.interact(page, BrowserTimeout)
            if self.mode == "fixture" and capture_fixture and signal == "confirmed" and not self.blocked:
                capture_fixture(page, self.pair["width"])
        except Error:
            signal = "unavailable"
        finally:
            context.close()
        elapsed = int((time.monotonic() - self.started) * 1000)
        if elapsed > MAX_SECONDS * 1000:
            self.stop("unavailable")
        if self.blocked or signal != "confirmed":
            self.details.pop("stableMs", None)
            self.details.pop("displayWidths", None)
        if self.blocked or signal != "layout_review":
            self.details.pop("reviewWidth", None)
        return {**self.details, "elapsedMs": min(elapsed, 120000), "signal": self.blocked or signal}


def run_browser(client: Client, issue: str, preview: str, browser=None, *, capture_fixture=None) -> dict:
    if capture_fixture is not None and client.mode != "fixture":
        raise Stopped("Images are available only for the disposable local example.")
    if browser is None:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as api:
            instance = launch(api)
            try:
                return run_browser(client, issue, preview, instance, capture_fixture=capture_fixture)
            finally:
                instance.close()
    job = client.get("jobs", issue)
    validate_job(job, origin(preview, client.mode))
    if client.origin == preview:
        raise Stopped("The preview and control service must be separate.")
    run = job["run"]
    claim = client.post(issue, job["revision"], "claim", {"run": run})
    probes = claim.get("probes", [])
    if (claim["run"] != run or [p.get("width") for p in probes] != list(WIDTHS)
            or len({p.get("trace") for p in probes}) != len(WIDTHS)
            or any(set(p) != {"trace", "width"} or not re.fullmatch(r"[a-f0-9]{32}", p["trace"]) for p in probes)):
        raise Stopped("Invalid claim. Do not submit.")
    revision = claim["revision"]

    def reserve(pair: dict) -> None:
        nonlocal revision
        revision = client.post(issue, revision, "arm", {**pair, "run": run, "release": job["release"]})["revision"]

    observations = []
    for pair in probes:
        if observations and observations[-1]["signal"] in ("unavailable", "outside_scope", "version_mismatch"):
            observations.append({**pair, "signal": "unavailable", "labelIndex": None,
                                 "release": None, "fingerprint": None, "elapsedMs": 0})
        else:
            observations.append(Probe(job, pair, client.mode, reserve).check(browser, capture_fixture=capture_fixture))
    tool = {"runner": RUNNER_VERSION, "browser": "Chromium-" + browser.version}
    updated = client.post(issue, revision, "browser", {"run": run, "probes": observations, "tool": tool})
    return {"id": issue, "revision": updated["revision"], "release": job["release"],
            "browser": [p["signal"] for p in observations], "receipt": "pending"}
