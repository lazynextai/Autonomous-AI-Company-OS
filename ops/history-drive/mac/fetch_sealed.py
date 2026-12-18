"""Network child. No access to the recovery key or decrypted output."""
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import resource
import secrets
import ssl
import stat
import sys
import time

HOST = "lazynext-history-drive.dry-hall-6a50.workers.dev"
PATH = "/v1/offline"
ROOT = Path(__file__).resolve().parents[1]


def require(ok):
    if not ok:
        raise ValueError("transfer")


def authorization(target):
    client = ROOT / "client"
    key = client / "device"
    st = key.lstat()
    require(stat.S_ISREG(st.st_mode) and st.st_uid == os.getuid() and st.st_nlink == 1)
    require(stat.S_IMODE(st.st_mode) == 0o600)
    sys.path.insert(0, str(client))
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    signing = Ed25519PrivateKey.from_private_bytes(key.read_bytes())
    public = signing.public_key().public_bytes_raw().hex().encode("ascii")
    require(hashlib.sha256(public).hexdigest() == json.loads((ROOT / "pins.json").read_bytes())["reader"])
    stamp = str(int(time.time()))
    nonce = secrets.token_hex(16)
    value = "\n".join(("history-offline-v1", "POST", "https://" + HOST + PATH, stamp, nonce, target))
    signature = signing.sign(value.encode("ascii")).hex()
    return "Device " + ".".join((stamp, nonce, target, signature))


def main():
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    require(sys.flags.isolated and sys.flags.no_site and os.environ.get("HOME") == "/var/empty")
    target = sys.argv[1]
    listing = bool(re.fullmatch(r"\d{4}-\d\d-\d\d", target))
    require(listing or re.fullmatch(r"run-[1-9]\d{0,21}-[1-9]\d{0,5}", target))
    limit = 256 * 1024 if listing else int(sys.argv[2])
    require(1024 < limit < 3 * 2**30)
    conn = http.client.HTTPSConnection(HOST, timeout=120, context=ssl.create_default_context())
    try:
        conn.request("POST", PATH, headers={
            "Authorization": authorization(target), "Content-Length": "0",
            "User-Agent": "Lazynext-Offline-Checks/1", "Accept-Encoding": "identity",
        })
        reply = conn.getresponse()
        if reply.status != 200:
            sys.exit(4 if reply.status in (401, 403, 404) else 5)
        expected = "application/json" if listing else "application/octet-stream"
        require(reply.getheader("Content-Type", "").split(";")[0].strip() == expected)
        require("no-store" in reply.getheader("Cache-Control", ""))
        require(reply.getheader("Content-Encoding", "identity") == "identity")
        count = 0
        while block := reply.read(128 * 1024):
            count += len(block)
            require(count <= limit)
            sys.stdout.buffer.write(block)
        require(count > 0 and (listing or count == limit))
    finally:
        conn.close()


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit(1)
