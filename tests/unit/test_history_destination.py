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
HISTORY_SCHEDULE = "37 * * * *"
DATABASE_SCHEDULE = "0 3 * * 0"


@pytest.fixture
def storage(monkeypatch):
    spec = importlib.util.spec_from_file_location("history_destination", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setenv("ACTIONS_ID_TOKEN_REQUEST_URL", AUTH_URL)
    monkeypatch.setenv("ACTIONS_ID_TOKEN_REQUEST_TOKEN", "one-time-fixture")
    return module


def test_history_runs_hourly_and_the_database_stays_weekly_in_one_protected_job():
    workflow = yaml.safe_load(WORKFLOW.read_text())
    triggers = workflow.get("on", workflow.get(True))
    assert set(triggers) == {"schedule", "workflow_dispatch"}
    assert triggers["schedule"] == [{"cron": HISTORY_SCHEDULE}, {"cron": DATABASE_SCHEDULE}]
    assert triggers["workflow_dispatch"]["inputs"]["save_history"]["default"] is False
    clock = triggers["workflow_dispatch"]["inputs"]["hourly_history"]
    assert clock["type"] == "boolean" and clock["required"] is False and clock["default"] is False
    assert list(workflow["jobs"]) == ["export"]
    job = workflow["jobs"]["export"]
    assert job["environment"] == {"name": "sealed-backups", "deployment": False}
    assert job["permissions"] == {"id-token": "write", "contents": "read"}
    last = job["steps"][-1]
    assert " ".join(last["if"].split()) == (
        "${{ !cancelled() && ( (inputs.save_history && !inputs.hourly_history) || "
        "(steps.plan.outputs.database == 'skip' && vars.HISTORY_DRIVE_ENABLED == 'true' && "
        "(inputs.hourly_history || vars.HISTORY_CLOCK_SOURCE != 'company')) ) }}"
    )
    assert last["run"] == "python3 -I ops/history-drive/request.py"
    assert "env" not in last
    assert "HISTORY_CONNECTION" not in WORKFLOW.read_text() + SCRIPT.read_text()
    sha = job["env"]["D1_RECIPIENT_SHA256"]
    assert re.fullmatch("[a-f0-9]{64}", sha)
    assert sha in (STORAGE / "index.mjs").read_text()
    assert "scheduled(" not in re.sub(r"//[^\n]*", "", (STORAGE / "index.mjs").read_text())


@pytest.mark.parametrize(("event", "schedule", "export", "expected"), [
    ("schedule", HISTORY_SCHEDULE, "", "skip"),
    ("schedule", HISTORY_SCHEDULE, "true", "skip"),
    ("schedule", DATABASE_SCHEDULE, "", "live"),
    ("schedule", DATABASE_SCHEDULE, "false", "live"),
    ("workflow_dispatch", "", "false", "sample"),
    ("workflow_dispatch", "", "", "sample"),
    ("workflow_dispatch", DATABASE_SCHEDULE, "false", "sample"),
    ("workflow_dispatch", "", "true", "live"),
    ("workflow_dispatch", "", "TRUE", "sample"),
    ("schedule", "", "", None),
    ("schedule", "0 3 * * *", "true", None),
    ("schedule", "37 3 * * 0", "", None),
    ("schedule", "* * * * *", "", None),
    ("schedule", "bad", "", None),
    ("pull_request", DATABASE_SCHEDULE, "true", None),
])
def test_database_plan_uses_trigger_not_start_time_and_requires_explicit_manual_export(
    tmp_path, event, schedule, export, expected
):
    job = yaml.safe_load(WORKFLOW.read_text())["jobs"]["export"]
    plan = job["steps"][0]
    assert plan["id"] == "plan" and plan["shell"] == "bash"
    assert plan["env"] == {
        "EXPORT_DATABASE": "${{ inputs.export_database }}",
        "BACKUP_SCHEDULE": "${{ github.event.schedule }}",
        "HOURLY_HISTORY": "${{ inputs.hourly_history }}",
        "VERIFY_ACCESS": "${{ inputs.verify_access }}",
    }
    # The job may wait in the queue across a day boundary. Run it without a clock.
    output = tmp_path / "outputs"
    run = subprocess.run(
        ["/bin/bash", "-e", "-o", "pipefail", "-c", plan["run"]],
        cwd=tmp_path,
        env={
            "GITHUB_EVENT_NAME": event, "EXPORT_DATABASE": export,
            "GITHUB_OUTPUT": str(output), "BACKUP_SCHEDULE": schedule,
            "HOURLY_HISTORY": "", "VERIFY_ACCESS": "",
            "PATH": str(tmp_path),
        },
        capture_output=True, timeout=10,
    )
    if expected is None:
        assert run.returncode != 0 and not output.exists()
    else:
        assert run.returncode == 0 and output.read_text() == f"database={expected}\n"


@pytest.mark.parametrize(("export", "verify", "allowed"), [
    ("false", "false", True), ("", "", True), ("true", "false", False),
    ("false", "true", False), ("true", "true", False),
])
def test_company_clock_cannot_request_a_database_operation(tmp_path, export, verify, allowed):
    plan = yaml.safe_load(WORKFLOW.read_text())["jobs"]["export"]["steps"][0]
    output = tmp_path / "result"
    result = subprocess.run(
        ["/bin/bash", "-e", "-o", "pipefail", "-c", plan["run"]],
        env={
            "GITHUB_EVENT_NAME": "workflow_dispatch", "HOURLY_HISTORY": "true",
            "EXPORT_DATABASE": export, "VERIFY_ACCESS": verify,
            "BACKUP_SCHEDULE": "", "GITHUB_OUTPUT": str(output), "PATH": str(tmp_path),
        }, capture_output=True, timeout=10,
    )
    if allowed:
        assert result.returncode == 0 and output.read_text() == "database=skip\n"
    else:
        assert result.returncode != 0 and not output.exists()


def test_hourly_history_runs_skip_database_secrets_setup_and_artifacts():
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
        "steps.plan.outputs.database == 'live' || (inputs.verify_access && !inputs.hourly_history)"
    )
    assert by_name["Encrypt a known sample"]["if"] == "steps.plan.outputs.database == 'sample'"
    assert by_name["Export and encrypt"]["if"] == "steps.plan.outputs.database == 'live'"
    assert by_name["Keep the encrypted file"]["if"] == f"success() && ({permitted})"
    assert [step["name"] for step in steps if "secrets." in str(step)] == [
        "Confirm database metadata", "Export and encrypt"
    ]
    assert "inputs.save_history && !inputs.hourly_history" in by_name["Verify the private history destination"]["if"]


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
