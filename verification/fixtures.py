"""Local-only example. State, roles and addresses are generated afresh per run."""
from __future__ import annotations

import html
import json
import os
import re
import secrets
import selectors
import shutil
import subprocess
import threading
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qsl

from .transport import Client, Stopped, request

ROOT = Path(__file__).resolve().parents[1]
PREVIEW_PATH = "/landing"
PROPOSAL = {
    "kind": "newsletter", "task": "WEB-41", "path": PREVIEW_PATH, "form": "newsletter",
    "labels": ["Email", "Work email"], "button": "Subscribe", "confirmation": "Subscribed",
    "reviewer": "review-1", "maxRuns": 2, "retainDays": 7,
}


@dataclass
class Site:
    scenario: str = "control"
    release: str = "build-101"
    observed_requests: int = 0
    records: dict = field(default_factory=dict)
    inbox_online: bool = True
    snapshot_reads: int = 0
    snapshot_lock: threading.Lock = field(default_factory=threading.Lock, repr=False)
    unreadable: set[str] = field(default_factory=set)
    sink_key: str = field(default_factory=lambda: secrets.token_hex(32), repr=False)
    writer_key: str = field(default_factory=lambda: secrets.token_hex(32), repr=False)
    eraser_key: str = field(default_factory=lambda: secrets.token_hex(32), repr=False)
    destination_url: str | None = None
    # Additional independent form identities for the three-journey walkthrough.
    preview_forms: dict[str, tuple[str, str]] = field(default_factory=dict)

    def add(self, trace: str, destination="qa-list", release=None, *, saved_address=None) -> None:
        row = {
            "id": secrets.token_hex(12), "destination": destination, "release": release or self.release,
        }
        if self.destination_url:
            # In this disposable form the entered test address is also
            # the subscriber. Keep the chosen value distinct from the trace.
            address = saved_address if saved_address is not None else trace + "@lazynext.invalid"
            alias = re.fullmatch(r"([0-9a-f]{32})@lazynext\.invalid", address)
            if not alias:
                raise Stopped("An invented subscriber address is required.")
            result = request(self.destination_url, "fixture", "/records", key=self.writer_key,
                             data=json.dumps({"trace": trace, "savedAlias": alias[1], **row}).encode())
            if result.status != 200 or result.json().get("saved") is not True:
                raise Stopped("Test destination rejected this record.")
        with self.snapshot_lock:
            self.records.setdefault(trace, []).append(row)

    def receive(self, trace: str, case: str | None = None, *, subscriber=None) -> None:
        self.observed_requests += 1
        chosen=case or self.scenario
        if chosen in {"silent_drop", "delayed"}:
            return
        self.add(trace, destination="other-list" if chosen == "misroute" else "qa-list",
                 release="prior-release" if chosen == "stale" else self.release, saved_address=subscriber)
        if chosen == "duplicate":
            self.add(trace, saved_address=subscriber)
        if chosen == "retry_notification":
            with self.snapshot_lock:
                self.records[trace].append(self.records[trace][-1].copy())


def page_html(case: str, *, after=False) -> str:
    head = ('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" '
            'content="width=device-width,initial-scale=1"><title>Field notes · Preview</title>'
            '<style>body{max-width:40rem;margin:12vh auto;padding:1rem;font:1rem/1.6 system-ui}'
            'label,input,button{display:block;font:inherit} input,button{margin:.5rem 0 1rem;'
            'padding:.4rem .65rem}input{max-width:90%}button{background:#18493b;color:white}'
            ':focus{outline:3px solid #2053af}</style><main><h1>Field notes</h1>')
    # New cases from a separate review of visually hidden confirmations.
    # Keep them reproducible on local copies with no outside assets.
    style = {
        "transparent_label": "label{opacity:0}",
        "transparent_field": "input{opacity:0}",
        "transparent_button": "button{opacity:0}",
        "transparent_form": "form{opacity:0}",
        "transparent_confirmation": "[role=status]{opacity:0}",
        "offscreen_confirmation": "[role=status]{position:fixed;left:-5000px}",
        "covered_form": 'main:after{content:"Loading";position:fixed;inset:0;background:white;z-index:50}',
        "covered_confirmation": 'main:after{content:"Loading";position:fixed;inset:0;background:white;z-index:50}' if after else "",
        "below_fold": "form{margin-top:1100px}",
        "compact_label": "label{display:inline}",
        "theme_change": "input,button{border-radius:.75rem}label{font-weight:bold}button{background:#204b65}",
        "button_colour": "button{background:white;color:white}",
        "label_colour": "label{background:white;color:white}",
        "input_colour": "input:valid{background:white;color:white}",
        "confirmation_colour": "[role=status]{color:white;background:white}",
        "thin_contact": "@media(min-width:600px) and (max-width:900px){form{display:none}}",
        "small_phone": "@media(max-width:360px){button{display:none}}",
        "desktop_menu": "@media(min-width:1400px){form{display:none}}",
        "complex_button": "button{background:linear-gradient(to right,black,teal)}",
    }.get(case)
    if style:
        head = head.replace("</style>", style + "</style>")
    if case == "new_header":
        head += '<header><a href="#top">Back to top</a></header>'
    if after:
        extra = {
            "confirmation_delay": """<script>setTimeout(()=>{
              document.querySelector('[role=status]').textContent='Unable to subscribe'},1800)</script>""",
            "temporary_error": """<script>setTimeout(()=>{
              const p=document.querySelector('[role=status]');
              p.textContent='Failed'; p.textContent='Subscribed'},420)</script>""",
            "alert_conflict": '<p role="alert">Delivery failed.</p>',
        }.get(case, "")
        return (head + '<p role="status">' + ("Processing" if case == "no_confirmation" else "Subscribed")
                + "</p>" + extra + "</main></html>")
    if case == "missing_form":
        return head + "<p>Back soon.</p></main></html>"
    label = "Work email" if case in {"renamed", "redesign"} else "Email"
    input_id = "field-7" if case in {"moved", "redesign"} else "email"
    before = '<a href="#policy">Policy</a>' if case in {"moved", "redesign"} else ""
    if case == "mobile_hidden":
        before += "<style>@media(max-width:480px){form{display:none}}</style>"
    if case == "desktop_hidden":
        before += "<style>@media(min-width:980px){form{display:none}}</style>"
    if case == "external":
        before += '<img src="https://example.invalid/blocked.png" alt="">'
    if case == "preconfirmed":
        before += '<p role="status">Subscribed</p>'
    field = f'<label for="{input_id}">{html.escape(label)}</label>'
    if case == "missing_label":
        field = ""
    if case == "hidden_label":
        field = '<label for="email" style="display:none">Email</label>'
    if case == "aria_only":
        field = ""
    attrs = {
        "removed_from_tab": 'tabindex="-1"', "aria_only": 'aria-label="Email"',
        "field_disabled": "disabled", "hidden_label": 'aria-label="Email"',
    }.get(case, "")
    field += f'<input type="email" autocomplete="email" required id="{input_id}" name="email" {attrs}>'
    if case == "ambiguous_field":
        field += '<label for="another">Email</label><input type="email" name="email" id="another">'
    if case == "extra_field":
        field += '<input type="hidden" name="real" value="unexpected">'
    if case == "consent_field":
        field += '<label><input required type="checkbox" name="optin">I agree</label>'
    submit = '<button type="submit"' + (' disabled' if case == "disabled" else '') + '>Subscribe</button>'
    if case == "ambiguous_button":
        submit += submit
    if case == "nested_button":
        submit = submit.replace("Subscribe", "<span>Subscribe</span>")
    if case == "button_removed":
        submit = ""
    if case == "wrong_order":
        submit = '<button type="submit" tabindex="1">Subscribe</button>'
    target = "/_lazynext/submit/" + ("other" if case == "wrong_form" else "newsletter")
    form = f'<form id="newsletter" method="post" action="{target}">{field}{submit}</form>'
    if case == "background_form":
        # A JS application using fetch and a local success message is a
        # different protocol from the agreed full-page native submission.
        form += '''<script>
          document.querySelector("form").onsubmit = async event => {
            event.preventDefault()
            await fetch(event.target.action, {method: "POST",
              body: new URLSearchParams(new FormData(event.target))})
            document.querySelector("main").innerHTML = '<p role="status">Subscribed</p>'
          }
        </script>'''
    if case == "duplicate_form":
        form += form
    if case == "new_layout":
        form = '<fieldset><legend>Sign up</legend>' + form + '</fieldset>'
    if case == "contradictory_label":
        form = form.replace(">Email</label>", ">Phone</label>").replace("required", 'required aria-label="Email"')
    if case == "redesign":
        form = '<section><h2>New issues</h2><article>' + form + '</article></section>'
    return head + before + form + "</main></html>"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass  # Never log query strings, form bodies or receipt identifiers.

    def answer(self, status: int, data: str, mime="text/html"):
        packet = data.encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(packet)))
        if self.server.kind == "preview":
            self.send_header("X-Lazynext-Preview", "sandbox")
            self.send_header("X-Lazynext-Release", self.server.site.release)
        self.end_headers()
        self.wfile.write(packet)

    def do_GET(self):
        site = self.server.site
        if self.server.kind == "preview":
            if self.path in site.preview_forms:
                form_id,scenario=site.preview_forms[self.path]
                content=page_html(scenario).replace('id="newsletter"',f'id="{form_id}"')
                content=content.replace("/_lazynext/submit/newsletter","/_lazynext/submit/"+form_id)
                return self.answer(200,content)
            if self.path != PREVIEW_PATH:
                return self.answer(404, "")
            if site.scenario == "redirect":
                return self.answer(302, "")
            return self.answer(200, page_html(site.scenario))
        if not secrets.compare_digest(self.headers.get("Authorization", ""), "Bearer " + site.sink_key):
            return self.answer(401, "")
        match = re.fullmatch(r"/receipts/([a-f0-9]{32})", self.path)
        if not match:
            return self.answer(404, "")
        if not site.inbox_online or match[1] in site.unreadable:
            return self.answer(503, "")
        trace = match[1]
        return self.answer(200, json.dumps({
            "complete": site.scenario != "delayed", "trace": trace, "events": site.records.get(trace, []),
        }), "application/json")

    def do_POST(self):
        site = self.server.site
        if self.server.kind == "inbox" and self.path == "/observations":
            if not secrets.compare_digest(self.headers.get("Authorization", ""), "Bearer " + site.sink_key):
                return self.answer(401, "")
            if not site.inbox_online:
                return self.answer(503, "")
            try:
                length = int(self.headers.get("Content-Length", "0"))
                data = json.loads(self.rfile.read(length)) if 0 < length <= 512 else None
            except (ValueError, UnicodeError):
                return self.answer(400, "")
            traces = data.get("traces") if isinstance(data, dict) else None
            if (not isinstance(traces, list) or len(traces) != 2 or len(data) != 1 or
                    not all(isinstance(t, str) and re.fullmatch(r"[a-f0-9]{32}", t) for t in traces)
                    or traces[0] == traces[1]):
                return self.answer(400, "")
            with site.snapshot_lock:
                site.snapshot_reads += 1
                probes = []
                for trace in traces:
                    events = site.records.get(trace, [])
                    ok = trace not in site.unreadable and site.scenario != "delayed" and len(events) <= 256
                    probes.append({"trace": trace, "complete": ok, "events": events if ok else []})
                result = json.dumps({"policy": "pair/1", "probes": probes})
            return self.answer(200, result, "application/json")
        routes={"/_lazynext/submit/"+name:sc for name,sc in site.preview_forms.values()}
        routes["/_lazynext/submit/newsletter"]=site.scenario
        if self.server.kind != "preview" or self.path not in routes:
            return self.answer(404, "")
        case=routes[self.path]
        if (self.headers.get("X-Lazynext-Release") != site.release
                or self.headers.get("X-Lazynext-Preview") != "sandbox"):
            return self.answer(409, "")
        length = int(self.headers.get("Content-Length", "0"))
        if not 1 <= length <= 256:
            return self.answer(400, "")
        fields = parse_qsl(self.rfile.read(length).decode(), keep_blank_values=True)
        if len(fields) != 1 or fields[0][0] != "email":
            return self.answer(400, "")
        match = re.fullmatch(r"([0-9a-f]{32})@lazynext\.invalid", fields[0][1])
        if not match:
            return self.answer(400, "")
        try:
            site.receive(match[1], case, subscriber=fields[0][1])
        except Stopped:
            return self.answer(503, "")
        return self.answer(200, page_html(case, after=True))


@contextmanager
def server(site: Site, kind: str):
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as instance:
        instance.kind, instance.site = kind, site
        thread = threading.Thread(target=instance.serve_forever, kwargs={"poll_interval": .05}, daemon=True)
        thread.start()
        try:
            yield "http://127.0.0.1:" + str(instance.server_port)
        finally:
            instance.shutdown()
            thread.join(timeout=3)


@contextmanager
def worker(preview: str | None, keys: dict, limit: int = 20, sink: dict | None = None):
    node = shutil.which("node")
    if not node or not (ROOT / "worker/node_modules/miniflare").exists():
        raise Stopped("Install Node and run npm ci --prefix worker to use the local demo.")
    env = {k: v for k, v in os.environ.items() if k in {"PATH", "HOME", "TMPDIR", "TEMP", "SystemRoot"}}
    with subprocess.Popen(
        [node, "scripts/pilot-local.mjs"], cwd=ROOT / "worker", text=True, env=env,
        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
    ) as child:
        try:
            child.stdin.write(json.dumps({"origin": preview, "keys": keys, "limit": limit, "sink": sink}) + "\n")
            child.stdin.flush()
            with selectors.DefaultSelector() as events:
                events.register(child.stdout, selectors.EVENT_READ)
                if not events.select(30):
                    raise Stopped("Local worker timed out.")
            message = child.stdout.readline()
            if not message:
                raise Stopped("Could not start the local worker.")
            yield json.loads(message)
        finally:
            child.stdin.close()
            try:
                child.wait(timeout=6)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


@dataclass
class Fixture:
    site: Site
    preview: str
    inbox: str
    control: str
    keys: dict = field(repr=False)

    def client(self, role: str) -> Client:
        return Client(self.control, "fixture", "agency-a", self.keys[role])

    def propose(self, issue: str, **overrides) -> dict:
        return self.client("operator").post(issue, 0, "propose", {**PROPOSAL, **overrides})

    def approve(self, issue: str, revision: int, *, permission="permit-1") -> dict:
        return self.client("operator").post(issue, revision, "authorize", {
            "release": self.site.release, "permission": permission, "minutes": 15, "sandboxConfirmed": True,
        })


@contextmanager
def fixture(scenario="control", limit=20, *, stored=False):
    with ExitStack() as resources:
        site = Site(scenario=scenario, inbox_online=scenario != "inbox_offline")
        preview = resources.enter_context(server(site, "preview"))
        keys = {role: secrets.token_hex(32) for role in ("browser", "operator", "reviewer", "receiver")}
        sink = {"reader": site.sink_key, "writer": site.writer_key, "eraser": site.eraser_key} if stored else None
        endpoints = resources.enter_context(worker(preview, keys, limit, sink))
        site.destination_url = endpoints.get("inbox")
        inbox = site.destination_url if stored else resources.enter_context(server(site, "inbox"))
        yield Fixture(site, preview, inbox, endpoints["url"], keys)

@contextmanager
def reference_fixture(mapping: str):
    """Three real loopback handlers and two disposable databases."""
    if mapping not in ("qa-list", "other-list"):
        raise Stopped("Use one of the synthetic list names.")
    site=Site()
    keys={role:secrets.token_hex(32) for role in ("operator","browser","receiver","reviewer")}
    sink={"reader": site.sink_key, "writer": site.writer_key, "reference": mapping}
    with worker(None,keys,limit=1,sink=sink) as endpoints:
        site.destination_url=endpoints["inbox"]
        yield Fixture(site,endpoints["preview"],site.destination_url,endpoints["url"],keys)
