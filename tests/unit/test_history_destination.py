"""Authorization, failure and privacy boundaries for the existing backup job."""

import importlib.util
import json
from pathlib import Path
import re
import subprocess
import urllib.parse

import pytest
import yaml


ROOT = Path(__file__).resolve().parents[2]
STORAGE = ROOT / "ops/history-drive"
SCRIPT = STORAGE / "request.py"
WORKFLOW = ROOT / ".github/workflows/backup.yml"
ENDPOINT = "lazynext-history-drive.dry-hall-6a50.workers.dev"
ISSUER = "pipelines.example.actions.githubusercontent.com"
AUTH_URL = f"https://{ISSUER}/idtoken?version=2&audience=ignore"


@pytest.fixture
def storage(monkeypatch):
    spec = importlib.util.spec_from_file_location("history_destination", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setenv("ACTIONS_ID_TOKEN_REQUEST_URL", AUTH_URL)
    monkeypatch.setenv("ACTIONS_ID_TOKEN_REQUEST_TOKEN", "one-time-fixture")
    return module


def test_history_runs_daily_in_the_same_protected_job():
    workflow = yaml.safe_load(WORKFLOW.read_text())
    triggers = workflow.get("on", workflow.get(True))
    assert set(triggers) == {"schedule", "workflow_dispatch"}
    assert triggers["schedule"] == [{"cron": "0 3 * * *"}]
    assert triggers["workflow_dispatch"]["inputs"]["save_history"]["default"] is False
    assert list(workflow["jobs"]) == ["export"]
    job = workflow["jobs"]["export"]
    assert job["environment"] == {"name": "sealed-backups", "deployment": False}
    assert job["permissions"] == {"id-token": "write", "contents": "read"}
    last = job["steps"][-1]
    assert last["if"] == (
        "${{ !cancelled() && (inputs.save_history || "
        "(github.event_name == 'schedule' && vars.HISTORY_DRIVE_ENABLED == 'true')) }}"
    )
    assert last["run"] == "python3 -I ops/history-drive/request.py"
    assert "env" not in last
    assert "HISTORY_CONNECTION" not in WORKFLOW.read_text() + SCRIPT.read_text()
    sha = job["env"]["D1_RECIPIENT_SHA256"]
    assert re.fullmatch("[a-f0-9]{64}", sha)
    assert sha in (STORAGE / "index.mjs").read_text()
    assert "scheduled(" not in re.sub(r"//[^\n]*", "", (STORAGE / "index.mjs").read_text())


@pytest.mark.parametrize(("event", "weekday", "export", "expected"), [
    *[("schedule", str(day), "", "skip") for day in range(1, 7)],
    ("schedule", "7", "", "live"),
    ("schedule", "1", "true", "skip"),
    ("workflow_dispatch", "7", "false", "sample"),
    ("workflow_dispatch", "7", "", "sample"),
    ("workflow_dispatch", "2", "true", "live"),
    ("workflow_dispatch", "2", "false", "sample"),
    ("schedule", "0", "", None),
    ("schedule", "bad", "", None),
    ("pull_request", "7", "true", None),
])
def test_database_plan_uses_the_utc_day_and_requires_explicit_manual_export(
    tmp_path, event, weekday, export, expected
):
    job = yaml.safe_load(WORKFLOW.read_text())["jobs"]["export"]
    plan = job["steps"][0]
    assert plan["id"] == "plan" and plan["shell"] == "bash"
    assert plan["env"] == {"EXPORT_DATABASE": "${{ inputs.export_database }}"}
    # Exercise the actual shell step with a fixed clock and no live credentials.
    clock = tmp_path / "date"
    clock.write_text('#!/bin/sh\n[ "$*" = "-u +%u" ] || exit 2\necho "$TEST_WEEKDAY"\n')
    clock.chmod(0o700)
    output = tmp_path / "outputs"
    run = subprocess.run(
        ["/bin/bash", "-e", "-o", "pipefail", "-c", plan["run"]],
        cwd=tmp_path,
        env={
            "GITHUB_EVENT_NAME": event, "EXPORT_DATABASE": export,
            "GITHUB_OUTPUT": str(output), "TEST_WEEKDAY": weekday,
            "PATH": f"{tmp_path}:/usr/bin:/bin",
        },
        capture_output=True, timeout=10,
    )
    if expected is None:
        assert run.returncode != 0 and not output.exists()
    else:
        assert run.returncode == 0 and output.read_text() == f"database={expected}\n"


def test_history_only_days_skip_database_secrets_setup_and_artifacts():
    steps = yaml.safe_load(WORKFLOW.read_text())["jobs"]["export"]["steps"]
    by_name = {step.get("name"): step for step in steps}
    tools = [step for step in steps if (
        step.get("uses", "").startswith("actions/setup-node@")
        or step.get("name") == "Install verified encryption tool"
        or step.get("run", "").startswith("npm ci")
    )]
    permitted = "steps.plan.outputs.database == 'live' || steps.plan.outputs.database == 'sample'"
    assert len(tools) == 3 and all(step["if"] == permitted for step in tools)
    assert by_name["Confirm database metadata"]["if"] == (
        "steps.plan.outputs.database == 'live' || inputs.verify_access"
    )
    assert by_name["Encrypt a known sample"]["if"] == "steps.plan.outputs.database == 'sample'"
    assert by_name["Export and encrypt"]["if"] == "steps.plan.outputs.database == 'live'"
    assert by_name["Keep the encrypted file"]["if"] == f"success() && ({permitted})"
    assert [step["name"] for step in steps if "secrets." in str(step)] == [
        "Confirm database metadata", "Export and encrypt"
    ]
    assert "steps.plan" not in by_name["Verify the private history destination"]["if"]


def test_bearers_only_go_to_their_intended_hosts(monkeypatch, storage, capsys):
    calls = []

    def request(host, method, path, token, limit, timeout):
        calls.append((host, method, path, token))
        if host == ISSUER:
            return json.dumps({"value": "header.payload.signature"}).encode()
        return b"Encrypted history verified"

    monkeypatch.setattr(storage, "request", request)
    storage.deliver()
    assert len(calls) == 2
    issuer, endpoint = calls
    assert issuer[:2] == (ISSUER, "GET")
    assert issuer[-1] == "one-time-fixture"
    parts = urllib.parse.urlsplit(issuer[2])
    assert parts.path == "/idtoken"
    assert urllib.parse.parse_qs(parts.query) == {
        "version": ["2"],
        "audience": ["https://lazynext.com/backup/history/v1"],
    }
    assert endpoint == (ENDPOINT, "POST", "/v1/save", "header.payload.signature")
    assert not any(capsys.readouterr())


@pytest.mark.parametrize("url", [
    "http://example.actions.githubusercontent.com/idtoken",
    "https://example.actions.githubusercontent.com.attacker.invalid/idtoken",
    "https://fakeactions.githubusercontent.com/idtoken",
    "https://example.actions.githubusercontent.com@outside.invalid/idtoken",
    "https://user:pass@example.actions.githubusercontent.com/idtoken",
    "https://example.actions.githubusercontent.com:8443/idtoken",
    "https://example.actions.githubusercontent.com//outside.invalid/anything",
    "https://example.actions.githubusercontent.com/idtoken#fragment",
])
def test_reject_untrusted_token_services(monkeypatch, storage, url):
    monkeypatch.setenv("ACTIONS_ID_TOKEN_REQUEST_URL", url)
    monkeypatch.setattr(storage, "request", lambda *_: pytest.fail("No HTTP allowed"))
    with pytest.raises((RuntimeError, ValueError)):
        storage.deliver()


@pytest.mark.parametrize("reply", [
    b"", b"verified", b"Encrypted history verified\n", b"Authorization failed",
])
def test_missing_or_inexact_positive_receipts_fail(monkeypatch, storage, reply, capsys):
    def fake_request(host, *_):
        return b'{"value":"header.payload.signature"}' if host == ISSUER else reply

    monkeypatch.setattr(storage, "request", fake_request)
    with pytest.raises(RuntimeError):
        storage.deliver()
    assert not any(capsys.readouterr())


@pytest.mark.parametrize("status,length", [(302, 5), (403, 6), (500, 1), (200, 129)])
def test_no_redirects_or_unbounded_private_error_data(monkeypatch, storage, status, length, capsys):
    records = []

    class Connection:
        def __init__(self, host, **kwargs):
            assert host == ENDPOINT
            self.status = status

        def request(self, method, path, headers):
            assert headers["Authorization"] == "Bearer synthetic"
            records.append((method, path))

        def getresponse(self):
            return self

        def read(self, limit):
            assert limit == 129
            return b"A" * length

        def close(self):
            records.append("closed")

    monkeypatch.setattr(storage.http.client, "HTTPSConnection", Connection)
    with pytest.raises(RuntimeError):
        storage.request(ENDPOINT, "POST", "/v1/save", "synthetic", 128, 5)
    assert records == [("POST", "/v1/save"), "closed"]
    assert not any(capsys.readouterr())
