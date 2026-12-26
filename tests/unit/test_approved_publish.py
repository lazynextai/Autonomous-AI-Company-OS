import copy
import json
import os

import pytest

from verification.publish import engine
from verification.publish.__main__ import menu
from verification.publish.cloud import settings_signature
from verification.publish.engine import Publish, Stop, locked, read
from verification.publish.proof import matches
from verification.publish.source import REPOSITORY, check_ci

SHA, FIRST, SECOND, THIRD = "a" * 40, *[f"{x:08d}-0000-0000-0000-000000000000" for x in [1, 2, 3]]
SITES = list(engine.SITES)


class Host:
    def __init__(self):
        self.current = dict.fromkeys(SITES, FIRST)
        self.assets = {}
        self.moves = []
        self.projects = []
        self.prepared = []
        self.reads = 0
        self.interrupt = None
        self.settings = dict.fromkeys(SITES, "c" * 64)

    def approve_source(self, revision):
        assert revision == SHA
        self.reads += 1
        if self.interrupt == ("source", self.reads):
            raise Stop("A newer version arrived.")

    def snapshot(self, site):
        return self.current[site], self.settings[site]

    def prepare(self, sites):
        self.prepared.append(list(sites))
        self.assets = {s: {f"/{n}": "a" * 64 for n in range(12)} for s in sites}
        if self.interrupt == "build":
            raise RuntimeError("private provider error")
        return "e" * 64 if "dashboard" in sites else None

    def upload(self, site):
        if self.interrupt == ("upload", site):
            raise Stop("Could not upload.")
        return SECOND

    def validate(self, site, version, signature):
        if self.interrupt == ("validate", site, version):
            raise Stop("Settings drift.")

    def promote(self, site, version):
        self.moves.append((site, version))
        self.current[site] = version
        if self.interrupt == ("connection", site, version):
            raise RuntimeError("No reply")

    def recheck(self, site, revision, stored, *, project_hash=None):
        self.projects.append((site, project_hash))
        assert stored == self.assets[site]
        return self.check(site, revision)

    def check(self, site, revision):
        if revision and self.interrupt in [
            ("change", site),
            ("probe", site),
            ("settings", site),
            ("cancel", site),
        ]:
            if self.interrupt[0] == "change":
                self.current[site] = THIRD
            if self.interrupt[0] == "settings":
                self.settings[site] = "f" * 64
            if self.interrupt[0] == "cancel":
                raise KeyboardInterrupt
            raise Stop("Page mismatched.")
        return 12


def release(tmp_path):
    return Publish(Host(), tmp_path / "history", lambda _: None, sleep=lambda _: None)


def test_exact_revision_approval_and_restore(tmp_path):
    r = release(tmp_path)
    plan = r.run(SHA, SITES, approved=None)
    assert read(plan)["status"] == "rehearsed" and r.host.moves == []
    for other in ["", "a", "b" * 40]:
        with pytest.raises(Stop):
            r.run(SHA, SITES, approved=other)
    for invalid in [[], ["live"], ["dashboard", "dashboard"], list(reversed(SITES))]:
        with pytest.raises(Stop):
            r.run(SHA, invalid, approved=SHA)
    assert r.host.moves == []
    report = r.run(SHA, SITES, approved=SHA)
    assert read(report)["status"] == "verified"
    assert read(report)["files"] == dict.fromkeys(SITES, 12)
    assert report.stat().st_mode & 0o077 == report.parent.stat().st_mode & 0o077 == 0
    assert r.host.moves == [(s, SECOND) for s in SITES]
    with pytest.raises(Stop):
        r.restore(report, "d" * 40)
    r.restore(report, SHA)
    assert r.host.moves[3:] == [(s, FIRST) for s in reversed(SITES)]
    assert read(report)["status"] == "restored"
    with pytest.raises(Stop):
        r.restore(report, SHA)


@pytest.mark.parametrize(
    "problem",
    ["build", ("source", 2), ("source", 3), ("upload", "public"), ("validate", "dashboard", SECOND)],
)
def test_fail_before_traffic(tmp_path, problem):
    r = release(tmp_path)
    r.host.interrupt = problem
    with pytest.raises(Stop) as exc:
        r.run(SHA, SITES, approved=SHA)
    assert "provider error" not in str(exc.value)
    assert r.host.moves == []
    assert read(r.path)["status"] == "stopped"


@pytest.mark.parametrize(
    "problem",
    [("probe", "public"), ("cancel", "dashboard"), ("connection", "dashboard", SECOND), ("source", 5)],
)
def test_restore_including_unknown_ack_and_interrupted_health_check(tmp_path, problem):
    r = release(tmp_path)
    r.host.interrupt = problem
    with pytest.raises(Stop):
        r.run(SHA, SITES, approved=SHA)
    assert read(r.path)["status"] == "restored"
    assert r.host.current == dict.fromkeys(SITES, FIRST)
    assert r.host.moves[-1] == ("workspace", FIRST)


@pytest.mark.parametrize("reason", ["change", "settings"])
def test_do_not_overwrite_another_release_or_new_setting(tmp_path, reason):
    r = release(tmp_path)
    r.host.interrupt = reason, "dashboard"
    with pytest.raises(Stop):
        r.run(SHA, SITES, approved=SHA)
    assert read(r.path)["status"] == "needs-review"
    assert ("dashboard", FIRST) not in r.host.moves
    assert r.host.current["workspace"] == FIRST
    with pytest.raises(Stop):
        r.restore(r.path, SHA)
    with pytest.raises(Stop):
        r.run(SHA, SITES, approved=SHA)


def test_exclusive_approval_and_resume_after_lost_process(tmp_path):
    r = release(tmp_path)
    with locked(r.root):
        with pytest.raises(Stop):
            r.run(SHA, SITES, approved=SHA)
    report = r.run(SHA, SITES, approved=SHA)
    data = read(report)
    data["status"] = "publishing"
    report.write_text(json.dumps(data))
    with pytest.raises(Stop):
        r.run(SHA, SITES, approved=SHA)
    asks = iter(["Review recovery", "Restore"])
    assert menu(r.root, lambda *a: next(asks)) == ("restore", SHA, SITES, report)
    r.restore(report, SHA)
    assert read(report)["status"] == "restored"

    def refuse(*args):
        return "Close"

    assert menu(r.root, refuse) is None


def test_menu_requires_exact_two_decisions(tmp_path):
    for decision, mode in [("Check only", "check"), ("Publish", "publish"), ("Close", None)]:
        responses = iter(["Review update", decision])
        selected = menu(tmp_path, lambda *args: next(responses), lambda: (SHA, "Example"))
        assert selected == ((mode, SHA, SITES, None) if mode else None)


def test_only_private_real_history_files(tmp_path):
    r = release(tmp_path)
    r.root.mkdir(mode=0o700)
    other = tmp_path / "other"
    other.mkdir(mode=0o700)
    ref = other / "link.json"
    ref.symlink_to(r.run(SHA, ["dashboard"], approved=SHA))
    with pytest.raises(Stop):
        r.restore(ref, SHA)
    with pytest.raises(Stop):
        read(ref)
    os.chmod(r.root, 0o755)
    with pytest.raises(Stop):
        r.run(SHA, SITES, approved=SHA)


def test_github_approval_requires_all_jobs_on_exact_push():
    repo = {"full_name": REPOSITORY}
    run = {
        "id": 18,
        "path": ".github/workflows/ci.yml",
        "event": "push",
        "head_branch": "main",
        "head_sha": SHA,
        "repository": repo,
        "head_repository": repo,
        "status": "completed",
        "conclusion": "success",
    }
    jobs = [
        {"name": name, "head_sha": SHA, "run_id": 18, "conclusion": "success"}
        for name in ["python", "worker", "dashboard"]
    ]

    def api(path):
        if path == "/commits/main":
            return {"sha": SHA}
        if path.startswith("/actions/workflows/ci.yml/"):
            return {"workflow_runs": [run]}
        assert path == "/actions/runs/18/jobs?filter=latest"
        return {"jobs": jobs, "total_count": len(jobs)}

    assert check_ci(SHA, api) == 18
    run["status"] = "in_progress"
    waits = []

    def finish(delay):
        waits.append(delay)
        run["status"] = "completed"

    with pytest.raises(Stop):
        check_ci(SHA, api)
    assert check_ci(SHA, api, attempts=3, sleep=finish) == 18 and waits == [15]
    run["status"] = "queued"

    def changed(path):
        if len(waits) > 1 and path == "/commits/main":
            return {"sha": "b" * 40}
        return api(path)

    with pytest.raises(Stop, match="version changed"):
        check_ci(SHA, changed, attempts=3, sleep=waits.append)
    run["status"] = "completed"
    for target, key, bad in [
        (run, "event", "pull_request"),
        (run, "head_repository", {"full_name": "fork"}),
        (run, "head_sha", "b" * 40),
        (jobs[1], "name", "python"),
        (jobs[2], "conclusion", "skipped"),
        (jobs[0], "run_id", 10),
    ]:
        old = target[key]
        target[key] = bad
        with pytest.raises(Stop):
            check_ci(SHA, api)
        target[key] = old


def test_asset_matching_exact_even_under_a_managed_policy():
    desired = b"User-agent: *\nDisallow: /\n"
    with_prefix = b"provider\n# END Cloudflare Managed Content\n\n" + desired
    assert matches(with_prefix, desired, "/robots.txt")
    assert not matches(with_prefix, desired, "/")
    assert not matches(with_prefix + b" ", desired, "/robots.txt")


def test_reject_cross_service_binding_changes():
    plain = dict(name="DELIVERY_MODE", type="plain_text", text="rehearsal")
    settings = {
        "compatibility_date": "2025-09-01",
        "compatibility_flags": ["nodejs_compat"],
        "bindings": [
            {"type": "assets", "name": "ASSETS"},
            plain,
            {"type": "service", "name": "COMPANY_API", "service": "ai-company-os"},
            {"type": "service", "name": "DELIVERY_API", "service": "lazynext-rehearsal-control"},
            {
                "type": "service",
                "name": "WORKSPACE_OWNER",
                "service": "lazynext-workspace",
                "entrypoint": "WorkspaceOwner",
            },
        ],
    }
    assert len(settings_signature("dashboard", settings)) == 64
    for index, key in [(1, "text"), (2, "service"), (4, "entrypoint")]:
        other = copy.deepcopy(settings)
        other["bindings"][index][key] = "unexpected"
        with pytest.raises(Stop):
            settings_signature("dashboard", other)


def test_stamp_checks_built_files_and_skips_package_directories(tmp_path):
    from verification.publish.source import build_stamp

    (tmp_path / "package.js").mkdir()
    external = tmp_path / "external.txt"
    external.write_text(SHA)
    (tmp_path / "linked.js").symlink_to(external)
    assert not build_stamp(tmp_path, SHA)
    (tmp_path / "revision.js").write_text(f'const revision="{SHA}"')
    assert build_stamp(tmp_path, SHA)


def test_owner_can_recheck_without_rebuilding_or_changing_traffic(tmp_path):
    r = release(tmp_path)
    report = r.run(SHA, SITES, approved=SHA)
    written = report.read_bytes()
    original = list(r.host.moves)
    answers = iter(["Review release", "Check sites"])
    assert menu(r.root, lambda *a: next(answers)) == ("verify", SHA, SITES, report)
    r.verify(report, SHA)
    assert r.host.prepared == [SITES]
    for condition in ("probe", "change", "settings"):
        r.host.current = dict.fromkeys(SITES, SECOND)
        r.host.settings = dict.fromkeys(SITES, "c" * 64)
        r.host.interrupt = condition, "public"
        with pytest.raises(Stop):
            r.verify(report, SHA)
        assert r.host.moves == original and report.read_bytes() == written
    with pytest.raises(Stop):
        r.verify(report, "b" * 40)
    r.host.interrupt = None
    r.host.current["dashboard"] = THIRD
    with pytest.raises(Stop):
        r.verify(report, SHA)
    assert report.read_bytes() == written and r.host.moves == original


def test_saved_overview_is_checked_again_even_when_only_one_site_changed(tmp_path):
    r = release(tmp_path)
    report = r.run(SHA, ["dashboard"], approved=SHA)
    record = read(report)
    assert record["versions"]["dashboard"]["project_hash"] == "e" * 64
    r.verify(report, SHA)
    assert r.host.projects == [("dashboard", "e" * 64)]
    for invalid in ["f" * 63, "x" * 64, 42, None, "/api/studio", "https://example.invalid/"]:
        record["versions"]["dashboard"]["project_hash"] = invalid
        engine.write(report, record)
        with pytest.raises(Stop, match="fingerprint"):
            r.verify(report, SHA)
    # Existing records still describe their own, older versions.
    del record["versions"]["dashboard"]["project_hash"]
    engine.write(report, record)
    r.verify(report, SHA)
    assert r.host.projects == [("dashboard", "e" * 64), ("dashboard", None)]
    report = r.run(SHA, ["workspace"], approved=SHA)
    record = read(report)
    assert "project_hash" not in record["versions"]["workspace"]
    record["versions"]["workspace"]["project_hash"] = "a" * 64
    engine.write(report, record)
    with pytest.raises(Stop, match="fingerprint"):
        r.verify(report, SHA)


def test_missing_overview_stops_before_any_upload(tmp_path, monkeypatch):
    r = release(tmp_path)
    monkeypatch.setattr(r.host, "prepare", lambda sites: None)
    monkeypatch.setattr(r.host, "upload", lambda site: pytest.fail("unexpected upload"))
    with pytest.raises(Stop, match="project copy"):
        r.run(SHA, ["dashboard"], approved=SHA)
    assert not r.host.moves


def test_public_manifest_can_never_replay_private_or_redirected_routes(tmp_path):
    from verification.publish.proof import check_manifest, manifest

    root = tmp_path / "workspace/public"
    root.mkdir(parents=True)
    (root / "index.html").write_text("example")
    (root / "decisions.txt").write_text("excluded")
    paths = manifest("workspace", tmp_path)
    assert list(paths) == ["/"]
    check_manifest("workspace", paths, tmp_path)
    for name in ("/api/home", "/decisions.txt", "//outside.invalid", "/settings"):
        with pytest.raises(Stop):
            check_manifest("workspace", {name: "e" * 64}, tmp_path)
    expected = {
        "/" + x: "d" * 64
        for x in [
            "favicon.ico",
            "apple-touch-icon.png",
            "icon-192.png",
            "icon-512.png",
            "robots.txt",
            "manifest.webmanifest",
            "_next/static/chunks/set-1.js",
            "_next/static/media/favicon.a-b.ico",
        ]
    }
    check_manifest("dashboard", expected, tmp_path)
    for name in [
        "/_next/static/x/../../data.js",
        "/_next/static/x/%2E%2E/file.js",
        "/_next/static/..",
        "/api/release",
        "/api/settings.js",
        "/login",
        "//outside.invalid",
    ]:
        with pytest.raises(Stop):
            check_manifest("dashboard", {**expected, name: "d" * 64}, tmp_path)


def test_one_changed_live_file_stops_the_whole_recheck(tmp_path):
    from verification.publish.proof import check_site, HOSTS
    import httpx
    from hashlib import sha256

    expected = {"/": sha256(b"first").hexdigest()}
    seen = []

    def serve(request):
        assert str(request.url).startswith(HOSTS["public"] + "/")
        assert not request.headers.get("cookie") and request.method == "GET"
        seen.append(request.url.path)
        return httpx.Response(
            200,
            content={
                "/practice": b'<section id="test-shop"><button id="quick-run">',
                "/retry": b'<section id="saved-order">',
            }.get(request.url.path, b"first"),
        )

    with httpx.Client(transport=httpx.MockTransport(serve)) as client:

        def run():
            return check_site(
                client, "public", SHA, tmp_path, "unused", sleep=lambda n: None, identities=expected
            )

        assert run() == 1
        expected["/"] = "a" * 64
        with pytest.raises(Stop, match="published public file"):
            run()
        assert len(seen) >= 11


def test_approved_sample_uses_committed_bytes_only(tmp_path, monkeypatch):
    from verification.publish import proof
    import subprocess

    monkeypatch.setattr(proof, "TOP", tmp_path)
    recorded = b"export const release = 1;\n"
    path = tmp_path / proof.SAMPLE
    path.parent.mkdir(parents=True)
    path.write_bytes(recorded)

    def git(*args):
        return subprocess.check_output(
            ["git", "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false",
             "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", *args],
            cwd=tmp_path,
            env={**proof.clean_env(), "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1"},
        ).decode().strip()

    git("init", "-q", "--object-format=sha1")
    git("add", proof.SAMPLE)
    git("commit", "-qm", "sample")
    version = git("rev-parse", "HEAD")
    path.write_bytes(b"unpublished")
    assert proof.approved_sample(version) == recorded
    for invalid in ["HEAD", "--help", SHA, "a" * 40 + ":README.md"]:
        with pytest.raises(Stop):
            proof.approved_sample(invalid)


def test_owner_check_requires_a_real_file_and_refuses_public_or_redirected_responses(tmp_path, monkeypatch):
    from hashlib import sha256
    import httpx
    from verification.publish import proof

    sample = b"export const release = 1;\n"
    asset = {"/one.js": sha256(b"asset").hexdigest()}
    seen = []
    private = {"cache-control": "private, no-store"}
    monkeypatch.setattr(proof, "approved_sample", lambda revision: {SHA: sample}[revision])

    def serve(request):
        assert request.method == "GET"
        assert str(request.url).startswith(proof.HOSTS["dashboard"] + "/")
        owner = request.headers.get("cookie") == "lazynext_session=fixture"
        path = request.url.path
        if path == "/one.js":
            assert not owner
            return httpx.Response(200, content=b"asset")
        if path == "/login":
            return httpx.Response(200)
        if path in {"/workspace", "/studio", "/checkout-test", "/deployments"}:
            if not owner:
                return httpx.Response(307, headers={"location": "/login"})
            return httpx.Response(200, headers={**private, "x-robots-tag": "noindex"}, html="owner")
        if path == "/api/code" and request.url.params.get("view") == "release":
            assert request.url.raw_path.decode() == proof.PROJECT
            if not owner:
                return httpx.Response(200 if fault == "copy-open" else 401)
            return httpx.Response(
                200,
                headers={"Cache-Control": "public"} if fault == "copy-cache" else private,
                json={"revision": "other" if fault == "copy-mismatch" else SHA},
            )
        if path == "/api/code" and request.url.params.get("view") == "file":
            assert request.url.raw_path.decode() == proof.READER
            seen.append(owner)
            if not owner:
                return httpx.Response(200 if fault == "unlocked" else 401)
            if fault == "redirect":
                return httpx.Response(302, headers={"location": "https://example.invalid/"})
            headers = {**private, "content-type": "text/plain; charset=utf-8"}
            if fault == "public":
                headers["cache-control"] = "public, no-store"
            if fault == "html":
                headers["content-type"] = "text/html"
            return httpx.Response(
                503 if fault == "unavailable" else 200,
                headers=headers,
                content=b"changed" if fault == "different" else sample,
            )
        if not owner:
            return httpx.Response(401)
        assert path in {"/api/studio", "/api/release"}
        return httpx.Response(200, headers=private, json={"revision": SHA, "maximum": 10})

    with httpx.Client(transport=httpx.MockTransport(serve), follow_redirects=True) as client:

        def run():
            return proof.check_site(
                client, "dashboard", SHA, tmp_path, "fixture", sleep=lambda _: None, identities=asset,
                project_hash=proof.digest({"revision": SHA}),
            )

        fault = None
        assert run() == 1
        assert seen == [False, True]
        for fault in ("unlocked", "redirect", "public", "html", "unavailable", "different"):
            seen.clear()
            with pytest.raises(Stop, match="source"):
                run()
            if fault == "unlocked":
                assert not any(seen)
        for fault in ("copy-open", "copy-cache", "copy-mismatch"):
            with pytest.raises(Stop, match="project details"):
                run()
