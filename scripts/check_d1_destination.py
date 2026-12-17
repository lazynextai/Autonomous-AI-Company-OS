"""Verify the configured D1 binding without querying or exporting any records."""

import http.client
import json
import os
from pathlib import Path
import re
import sys
import tomllib

CONFIG = Path(__file__).resolve().parents[1] / "worker/wrangler.toml"


def check_destination(account, token, config):
    databases = tomllib.loads(config.read_text()).get("d1_databases", [])
    matches = [item for item in databases if item.get("binding") == "DB"]
    if len(matches) != 1 or not re.fullmatch("[a-f0-9]{32}", account) or not token:
        return False
    binding = matches[0]
    uuid = binding.get("database_id", "")
    if binding.get("database_name") != "ai-company-db" or not re.fullmatch(
        "[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}", uuid
    ):
        return False
    # Use a fixed TLS origin. Never follow a redirect carrying this credential.
    conn = http.client.HTTPSConnection("api.cloudflare.com", timeout=20)
    try:
        conn.request("GET", f"/client/v4/accounts/{account}/d1/database/{uuid}",
                     headers={"Authorization": f"Bearer {token}",
                              "User-Agent": "Lazynext-Backup-Check/1.0"})
        response = conn.getresponse()
        if response.status != 200:
            return False
        body = json.loads(response.read(65536))
        info = body.get("result")
        return (body.get("success") is True and isinstance(info, dict)
                and info.get("uuid") == uuid and info.get("name") == binding["database_name"])
    finally:
        conn.close()


if __name__ == "__main__":
    try:
        ready = check_destination(os.environ.get("CLOUDFLARE_ACCOUNT_ID", ""),
                                  os.environ.get("D1_SNAPSHOT_TOKEN", ""), CONFIG)
    except (OSError, ValueError, http.client.HTTPException, TypeError, AttributeError):
        ready = False
    if not ready:
        sys.exit("Could not confirm the configured database. No export requested.")
    print("Confirmed the expected database using metadata only.")
