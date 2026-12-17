"""Run the sealed D1 export without sourcing shell code or writing into Git."""

import argparse
import hashlib
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import tempfile
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def private_directory(path):
    path.mkdir(mode=0o700, exist_ok=True)
    info = path.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid()
            and not info.st_mode & 0o077 and not path.resolve().is_relative_to(ROOT),
            "Use an owner-only backup directory outside the project.")


def recipient(vault):
    policy = (ROOT / ".github/workflows/backup.yml").read_text()
    pins = re.findall(r"^\s*D1_RECIPIENT_SHA256: ([a-f0-9]{64})$", policy, re.M)
    require(len(pins) == 1, "Missing or ambiguous backup recipient policy.")
    for path in vault.glob("*.recipient"):
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 4096:
            continue
        value = path.read_bytes().rstrip(b"\r\n")
        if hashlib.sha256(value).hexdigest() == pins[0]:
            return value.decode("ascii"), pins[0]
    raise SystemExit("Install the approved public .recipient file before starting.")


def credentials():
    # CLOUDFLARE_API_TOKEN in the operator environment authenticates the
    # application, not the provider. Do not forward that value to Wrangler.
    values = {}
    path = ROOT / ".env"
    if path.is_file() and not (
        os.environ.get("CLOUDFLARE_ACCOUNT_ID") and os.environ.get("D1_BACKUP_TOKEN")
    ):
        from dotenv import dotenv_values
        values = dotenv_values(path, interpolate=False)
    values.update(os.environ)
    token = values.get("D1_BACKUP_TOKEN") or values.get("CLOUDFLARE_DEPLOY_TOKEN")
    account = values.get("CLOUDFLARE_ACCOUNT_ID")
    require(account and token, "Missing account or export credentials.")
    return {"CLOUDFLARE_ACCOUNT_ID": account, "CLOUDFLARE_API_TOKEN": token}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["live", "sample"], nargs="?", default="live")
    mode = parser.parse_args().mode
    os.umask(0o077)
    parent = Path.home() / ".lazynext"
    parent.mkdir(mode=0o700, exist_ok=True)
    require(not parent.is_symlink() and parent.stat().st_uid == os.getuid()
            and not parent.stat().st_mode & 0o022, "Unsafe local settings directory.")
    vault = parent / "company-recovery"
    private_directory(vault)
    public, pin = recipient(vault)
    target = vault / "local-backups"
    private_directory(target)
    env = {
        "PATH": str(vault / "bin") + os.pathsep + os.environ["PATH"],
        "HOME": str(Path.home()),
        "D1_BACKUP_RECIPIENT": public,
        "D1_RECIPIENT_SHA256": pin,
        "CI": "true",
    }
    if mode == "live":
        env.update(credentials())
    with tempfile.TemporaryDirectory(dir=target, prefix=".export-") as scratch:
        env.update(RUNNER_TEMP=scratch, TMPDIR=scratch)
        subprocess.run(["bash", str(ROOT / "scripts/seal_d1_backup.sh"), mode],
                       env=env, check=True, cwd=ROOT)
        sealed = Path(scratch) / "company.sql.age"
        info = sealed.lstat()
        require(stat.S_ISREG(info.st_mode) and not info.st_mode & 0o077,
                "Missing or unsafe encrypted export.")
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        # Publishing by hard link is atomic and never replaces a previous copy.
        output = target / f"d1-{mode}-{stamp}-{secrets.token_hex(4)}.sql.age"
        os.link(sealed, output, follow_symlinks=False)
    print(f"Encrypted {mode} backup saved in {output}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, UnicodeError, ImportError, subprocess.CalledProcessError):
        raise SystemExit("Backup stopped. Check tools, credentials and private storage.") from None
