"""Check the recovery boundary with fixtures in an empty checkout."""

import hashlib
import os
from pathlib import Path
import shutil
import subprocess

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
    assert "if" not in upload  # success only
    (export,) = [s for s in steps if "CLOUDFLARE_API_TOKEN" in s.get("env", {})]
    assert export["if"] == "github.event_name == 'schedule' || inputs.export_database"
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
