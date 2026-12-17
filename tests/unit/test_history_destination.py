"""Authorization, failure and privacy boundaries for the existing backup job."""

import importlib.util
import json
from pathlib import Path
import re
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


def test_existing_backup_schedule_and_environment_are_preserved():
    workflow = yaml.safe_load(WORKFLOW.read_text())
    triggers = workflow.get("on", workflow.get(True))
    assert set(triggers) == {"schedule", "workflow_dispatch"}
    assert triggers["schedule"] == [{"cron": "0 3 * * 0"}]
    assert triggers["workflow_dispatch"]["inputs"]["save_history"]["default"] is False
    assert list(workflow["jobs"]) == ["export"]
    job = workflow["jobs"]["export"]
    assert job["environment"] == {"name": "sealed-backups", "deployment": False}
    assert job["permissions"] == {"id-token": "write", "contents": "read"}
    last = job["steps"][-1]
    assert "inputs.save_history" in last["if"]
    assert "github.event_name == 'schedule'" in last["if"]
    assert "vars.HISTORY_DRIVE_ENABLED == 'true'" in last["if"]
    assert "!cancelled()" in last["if"]
    assert last["run"] == "python3 -I ops/history-drive/request.py"
    assert "env" not in last
    assert "HISTORY_CONNECTION" not in WORKFLOW.read_text() + SCRIPT.read_text()
    sha = job["env"]["D1_RECIPIENT_SHA256"]
    assert re.fullmatch("[a-f0-9]{64}", sha)
    assert sha in (STORAGE / "index.mjs").read_text()
    assert "scheduled(" not in re.sub(r"//[^\n]*", "", (STORAGE / "index.mjs").read_text())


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
