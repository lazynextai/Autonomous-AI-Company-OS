"""Check the recovery boundary with fixtures in an empty checkout."""

import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
RECIPIENT = "age1fixture"
HEADER = b"age-encryption.org/v1\n"


def test_upload_is_a_single_encrypted_file_on_main():
    config = yaml.safe_load((ROOT / ".github/workflows/backup.yml").read_text())
    # PyYAML also interprets the unquoted word "on" as True.
    triggers = config.get("on", config.get(True))
    assert set(triggers) == {"workflow_dispatch", "schedule"}
    assert triggers["workflow_dispatch"]["inputs"]["export_database"]["default"] is False
    assert config["permissions"] == {"contents": "read"}
    (job,) = config["jobs"].values()
    assert "github.ref == 'refs/heads/main'" in job["if"]
    steps = job["steps"]
    (upload,) = [s for s in steps if s.get("uses", "").startswith("actions/upload-artifact@")]
    assert upload["with"]["path"] == "${{ runner.temp }}/company.sql.age"
    assert upload["with"]["if-no-files-found"] == "error"
    assert upload["if"] == (
        "success() && (steps.plan.outputs.database == 'live' || steps.plan.outputs.database == 'sample')"
    )
    assert "steps.plan.outputs.database == 'live' && 'd1-encrypted' || 'd1-sample'" in upload["with"]["name"]
    (export,) = [s for s in steps if "CLOUDFLARE_API_TOKEN" in s.get("env", {})]
    assert export["if"] == "steps.plan.outputs.database == 'live'"
    assert export["run"] == "bash scripts/seal_d1_backup.sh live"
    assert steps.index(export) < steps.index(upload)


@pytest.fixture
def execute(tmp_path):
    scripts = tmp_path / "scripts"
    scripts.mkdir()
    script = scripts / "seal_d1_backup.sh"
    shutil.copyfile(ROOT / "scripts" / script.name, script)
    runner = tmp_path / "runner temp"
    runner.mkdir()
    tools = tmp_path / "worker/node_modules/.bin"
    tools.mkdir(parents=True)
    # Simulate an error even after a partial export or partial encryption.
    wrangler = tools / "wrangler"
    wrangler.write_text(
        """#!/usr/bin/env bash
set -eu
touch "$CALLED"
echo 'private diagnostic' >&2
[[ $1 == d1 && $2 == export && $3 == ai-company-db && $4 == --remote && $5 == --output ]]
if [[ $FAIL_AT == empty ]]; then : > "$6"; exit 0; fi
echo 'private test record' > "$6"
[[ $FAIL_AT != export ]]
"""
    )
    age = tools / "age"
    age.write_text(
        """#!/usr/bin/env bash
set -eu
[[ $1 == -r && $2 == age1fixture && $3 == -o ]]
if [[ $FAIL_AT == preflight ]]; then exit 1; fi
if [[ $4 == */check ]]; then touch "$4"; exit 0; fi
if [[ $FAIL_AT == plaintext ]]; then cp "$5" "$4"; exit 0; fi
printf 'age-encryption.org/v1\\nfixture\\n' > "$4"
[[ $FAIL_AT != encryption ]]
"""
    )
    for tool in (age, wrangler):
        tool.chmod(0o700)
    marker = tmp_path / "export-requested"

    def run(mode, fail_at=""):
        env = {
            "PATH": str(tools) + os.pathsep + os.environ["PATH"],
            "RUNNER_TEMP": str(runner),
            "D1_BACKUP_RECIPIENT": RECIPIENT + "\n",
            "D1_RECIPIENT_SHA256": hashlib.sha256(RECIPIENT.encode()).hexdigest(),
            "CALLED": str(marker),
            "FAIL_AT": fail_at,
        }
        if mode == "live" and fail_at != "credentials":
            env.update(CLOUDFLARE_API_TOKEN="fixture", CLOUDFLARE_ACCOUNT_ID="fixture")
        if fail_at == "wrong":
            env["D1_BACKUP_RECIPIENT"] = "age1unexpected"
        if fail_at == "missing":
            del env["D1_BACKUP_RECIPIENT"]
        result = subprocess.run(
            ["bash", str(script), mode], env=env, cwd=tmp_path,
            capture_output=True, timeout=15, check=False,
        )
        assert b"private" not in result.stdout + result.stderr
        return result.returncode, marker.exists(), list(runner.iterdir())

    return run


@pytest.mark.parametrize("mode", ["sample", "live"])
def test_only_sealed_output_remains(execute, mode):
    code, exported, files = execute(mode)
    assert code == 0
    assert exported == (mode == "live")
    (sealed,) = files
    assert sealed.name == "company.sql.age"
    assert sealed.read_bytes() == HEADER + b"fixture\n"
    assert sealed.stat().st_mode & 0o077 == 0


@pytest.mark.parametrize("failure", ["missing", "wrong", "preflight", "credentials"])
def test_rejects_before_export(execute, failure):
    code, exported, files = execute("live", failure)
    assert code != 0 and not exported and not files


@pytest.mark.parametrize("failure", ["empty", "export", "encryption", "plaintext"])
def test_failed_exports_leave_nothing_to_upload(execute, failure):
    code, exported, files = execute("live", failure)
    assert code != 0 and exported and not files


@pytest.fixture
def workstation(tmp_path):
    root = tmp_path / "checkout"
    scripts = root / "scripts"
    scripts.mkdir(parents=True)
    for name in ("db_backup.sh", "local_d1_backup.py", "seal_d1_backup.sh"):
        shutil.copyfile(ROOT / "scripts" / name, scripts / name)
    policy = root / ".github/workflows/backup.yml"
    policy.parent.mkdir(parents=True)
    pin = hashlib.sha256(RECIPIENT.encode()).hexdigest()
    policy.write_text(f"  D1_RECIPIENT_SHA256: {pin}\n")
    home = tmp_path / "test home"
    vault = home / ".lazynext/company-recovery"
    vault.mkdir(parents=True, mode=0o700)
    (vault / "test.recipient").write_text(RECIPIENT + "\n")
    age = vault / "bin/age"
    age.parent.mkdir()
    age.write_text("""#!/usr/bin/env bash
set -eu
[[ $1 == -r && $2 == age1fixture && $3 == -o ]]
[[ $4 == */check ]] || test -s "$5"
printf 'age-encryption.org/v1\\nfixture\\n' > "$4"
""")
    wrangler = root / "worker/node_modules/.bin/wrangler"
    wrangler.parent.mkdir(parents=True)
    wrangler.write_text("""#!/usr/bin/env bash
set -eu
touch "$HOME/requested"
[[ $CLOUDFLARE_API_TOKEN == limited-test-key && $CLOUDFLARE_ACCOUNT_ID == fixture ]]
[[ $6 == "$HOME/.lazynext/company-recovery/local-backups/"* ]]
[[ $WRANGLER_LOG_PATH == "$RUNNER_TEMP/"* ]]
echo 'private diagnostic' >&2
echo 'private fixture record' > "$6"
[[ ! -f "$HOME/interrupt" ]]
""")
    for f in (age, wrangler):
        f.chmod(0o700)
    (root / ".env").write_text('UNRELATED=$(touch "$HOME/executed")\n')

    def run(*args):
        env = {"HOME": str(home), "PATH": str(Path(sys.executable).parent) + os.pathsep + os.environ["PATH"],
               "CLOUDFLARE_ACCOUNT_ID": "fixture", "CLOUDFLARE_API_TOKEN": "app-only",
               "D1_BACKUP_TOKEN": "limited-test-key", "CLOUDFLARE_DEPLOY_TOKEN": "other"}
        result = subprocess.run(
            ["bash", str(scripts / "db_backup.sh"), *args], env=env,
            cwd=tmp_path, capture_output=True, timeout=20, check=False,
        )
        assert not (home / "executed").exists()
        assert not list(root.rglob("*.sql"))
        for value in (b"private fixture", b"private diagnostic", b"limited-test-key"):
            assert value not in result.stdout + result.stderr
        return result.returncode

    return run, vault, home


def test_local_backup_retains_only_encrypted_files(workstation):
    run, vault, home = workstation
    assert run("sample") == 0 and not (home / "requested").exists()
    assert run() == 0 and (home / "requested").exists()
    assert run("live") == 0
    target = vault / "local-backups"
    files = list(target.iterdir())
    assert len(files) == 3
    assert not target.stat().st_mode & 0o077
    for f in files:
        assert f.name.endswith(".sql.age") and not f.stat().st_mode & 0o077
        assert f.read_bytes() == HEADER + b"fixture\n"


@pytest.mark.parametrize("fault", ["wrong recipient", "public folder", "symlink", "unknown mode"])
def test_local_backup_rejects_unsafe_configuration_before_access(workstation, fault):
    run, vault, home = workstation
    if fault == "wrong recipient":
        (vault / "test.recipient").write_text("age1unknown")
    elif fault == "public folder":
        vault.chmod(0o755)
    elif fault == "symlink":
        (vault / "local-backups").symlink_to(home)
    assert run("unknown" if fault == "unknown mode" else "live") != 0
    assert not (home / "requested").exists()


def test_local_partial_export_is_removed_and_old_backup_preserved(workstation):
    run, vault, home = workstation
    assert run("sample") == 0
    (saved,) = (vault / "local-backups").iterdir()
    (home / "interrupt").touch()
    assert run("live") != 0 and (home / "requested").exists()
    assert list((vault / "local-backups").iterdir()) == [saved]
    assert saved.read_bytes() == HEADER + b"fixture\n"


def test_scheduled_export_uses_main_only_environment_and_dedicated_token():
    raw = (ROOT / ".github/workflows/backup.yml").read_text()
    config = yaml.safe_load(raw)
    (job,) = config["jobs"].values()
    assert job["environment"] == {"name": "sealed-backups", "deployment": False}
    assert "secrets.CLOUDFLARE_API_TOKEN" not in raw
    dispatch = config.get("on", config.get(True))["workflow_dispatch"]
    assert dispatch["inputs"]["verify_access"]["default"] is False
    check, export = [s for s in job["steps"] if "secrets.D1_SNAPSHOT_TOKEN" in str(s)]
    assert "inputs.verify_access" in check["if"]
    assert "inputs.verify_access" not in export["if"]
    assert check["env"]["D1_SNAPSHOT_TOKEN"] == export["env"]["CLOUDFLARE_API_TOKEN"]
    assert check["run"] == "python3 -I scripts/check_d1_destination.py"
    assert export["run"] == "bash scripts/seal_d1_backup.sh live"


def test_backup_verification_only_reads_configured_metadata(monkeypatch, tmp_path):
    from scripts import check_d1_destination as check

    config = tmp_path / "wrangler.toml"
    identifier = "a0000000-bbbb-cccc-dddd-000000000000"
    config.write_text(f'[[d1_databases]]\nbinding="DB"\ndatabase_name="ai-company-db"\ndatabase_id="{identifier}"')
    account = "a" * 32
    requests = []

    class Metadata:
        status = 200
        name = "ai-company-db"

        def __init__(self, host, timeout):
            assert host == "api.cloudflare.com" and timeout > 0

        def request(self, method, path, headers):
            assert headers["Authorization"] == "Bearer fixture"
            assert method == "GET" and path == f"/client/v4/accounts/{account}/d1/database/{identifier}"
            requests.append(path)

        def getresponse(self):
            return self

        def read(self, limit):
            import json
            return json.dumps({"success": True, "result": {"name": self.name, "uuid": identifier}}).encode()

        def close(self):
            pass

    monkeypatch.setattr(check.http.client, "HTTPSConnection", Metadata)
    assert not check.check_destination(account, "", config)
    assert not check.check_destination("wrong", "fixture", config)
    assert not requests
    assert check.check_destination(account, "fixture", config)
    Metadata.name = "other"
    assert not check.check_destination(account, "fixture", config)
    Metadata.status = 302
    assert not check.check_destination(account, "fixture", config)
    assert len(requests) == 3
