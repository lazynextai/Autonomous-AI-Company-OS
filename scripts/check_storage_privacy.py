"""Check public access settings for the project's private Cloudflare storage."""

import os
from pathlib import Path
import re
import sys
import tomllib

import httpx
from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[1]


class Unverified(Exception):
    """Missing permissions or incomplete provider response."""


def access(settings):
    account = settings.get("CLOUDFLARE_ACCOUNT_ID") or ""
    if not re.fullmatch("[0-9a-f]{32}", account):
        raise Unverified
    headers = {"User-Agent": "Lazynext-Storage-Check/1.0"}
    if token := settings.get("CLOUDFLARE_R2_AUDIT_TOKEN"):
        headers["Authorization"] = f"Bearer {token}"
    elif settings.get("CLOUDFLARE_API_KEY") and settings.get("CLOUDFLARE_EMAIL"):
        headers.update({"X-Auth-Key": settings["CLOUDFLARE_API_KEY"],
                        "X-Auth-Email": settings["CLOUDFLARE_EMAIL"]})
    else:
        raise Unverified
    return account, headers


def verify(client, settings, media):
    account, headers = access(settings)

    def read(bucket, category):
        endpoint = (f"https://api.cloudflare.com/client/v4/accounts/{account}/r2/"
                    f"buckets/{bucket}/domains/{category}")
        result = client.get(endpoint, headers=headers, follow_redirects=False, timeout=20)
        if result.status_code != 200:
            raise Unverified
        body = result.json()
        if not isinstance(body, dict) or body.get("success") is not True or not isinstance(body.get("result"), dict):
            raise Unverified
        return body["result"]

    buckets = {media, settings.get("R2_BUCKET") or media}
    for bucket in buckets:
        if not re.fullmatch("[a-z0-9][a-z0-9-]{1,61}[a-z0-9]", bucket):
            raise Unverified
        enabled = read(bucket, "managed").get("enabled")
        domains = read(bucket, "custom").get("domains")
        if not isinstance(enabled, bool) or not isinstance(domains, list):
            raise Unverified
        if enabled or domains:
            return False
    return True


def main():
    try:
        config = tomllib.loads((ROOT / "worker/wrangler.toml").read_text())
        media, = (x["bucket_name"] for x in config["r2_buckets"] if x["binding"] == "MEDIA")
        settings = dotenv_values(ROOT / ".env", interpolate=False)
        settings.update(os.environ)
        with httpx.Client(trust_env=False) as client:
            private = verify(client, settings, media)
    except (Unverified, httpx.HTTPError, OSError, ValueError, KeyError, TypeError, UnicodeError):
        # Keep headers, hostnames and the provider response out of logs.
        sys.exit("Storage check incomplete. Confirm account, bucket settings and read permissions.")
    if not private:
        sys.exit("Storage has a public route or domain binding. Review it before storing private data.")
    print("Checked storage settings. Managed public access is off and there are no custom domains.")


if __name__ == "__main__":
    main()
