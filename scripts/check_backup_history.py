"""On-demand warning for missing or smaller backup files. Never download an object."""

import argparse
from datetime import datetime, timedelta, timezone
import os
import re
import sys
import tomllib

import httpx
from dotenv import dotenv_values

from scripts.check_storage_privacy import ROOT, Unverified, access, verify

SERVICES = {"postiz": "Posting", "listmonk": "Mailing", "mattermost": "Team chat"}
STALE = timedelta(hours=6)
WINDOW = timedelta(days=14)
PAGE_SIZE = 1000


def listing(client, settings, bucket, prefix):
    """List only the expected folder. Never use an object name as a request URL."""
    account, headers = access(settings)
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,61}[a-z0-9]", bucket):
        raise Unverified
    endpoint = f"https://api.cloudflare.com/client/v4/accounts/{account}/r2/buckets/{bucket}/objects"
    options = {"per_page": PAGE_SIZE, "prefix": prefix}
    cursors = set()
    for _ in range(100):
        response = client.get(endpoint, headers=headers, params=options, follow_redirects=False, timeout=30)
        if response.status_code != 200:
            raise Unverified
        data = response.json()
        if not isinstance(data, dict) or data.get("success") is not True:
            raise Unverified
        rows, info = data.get("result"), data.get("result_info", {})
        if not isinstance(rows, list) or not isinstance(info, dict) or len(rows) > PAGE_SIZE:
            raise Unverified
        for row in rows:
            if not isinstance(row, dict) or not isinstance(row.get("key"), str) or not row["key"].startswith(prefix):
                raise Unverified
            yield row["key"][len(prefix):], row.get("last_modified"), row.get("size")
        cursor = info.get("cursor")
        truncated = info.get("is_truncated", False)
        if truncated is False and not cursor:
            if len(rows) == PAGE_SIZE and "is_truncated" not in info:
                raise Unverified
            return
        if truncated is not True or not isinstance(cursor, str) or not cursor or cursor in cursors:
            raise Unverified
        cursors.add(cursor)
        options["cursor"] = cursor
    raise Unverified


def history(rows, now, legacy=False, separate_files=False):
    # rclone crypt standard names, checked by the offline crypt drill. The
    # rolling name pads to 16 bytes and dated names pad to 32 before base32.
    rolling = r"latest\.sql\.gz" if legacy else r"[0-9a-v]{26}"
    dated = r"pg-\d{8}T\d{6}\.sql\.gz" if legacy else r"[0-9a-v]{52}"
    versions, names, latest, files = [], set(), None, None
    for name, stamp, size in rows:
        if name in names or type(size) is not int or size <= 0 or not isinstance(stamp, str):
            raise Unverified
        names.add(name)
        try:
            at = datetime.fromisoformat(stamp)
        except ValueError:
            raise Unverified from None
        if not at.tzinfo or at > now + timedelta(minutes=5):
            raise Unverified
        point = (at.astimezone(timezone.utc), size)
        if re.fullmatch(dated, name):
            versions.append(point)
        elif re.fullmatch(rolling, name) and latest is None:
            latest = point
        elif legacy and separate_files and name == "files-latest.tgz":
            files = point
        else:
            raise Unverified
    versions.sort()
    recent = [v for v in versions if v[0] >= now - WINDOW]
    warnings = []
    if len(recent) < 2:
        warnings.append("Fewer than two dated copies in the last 14 days.")
    if not versions or now - versions[-1][0] >= STALE:
        warnings.append("No dated copy in the last six hours.")
    if not latest or now - latest[0] >= STALE:
        warnings.append("The current recovery copy is missing or older than six hours.")
    elif not versions or latest[1] != versions[-1][1] or abs(latest[0] - versions[-1][0]) > timedelta(minutes=5):
        warnings.append("The current recovery copy and newest dated file differ in size or timing.")
    if separate_files and (not files or now - files[0] >= STALE or not latest or
                           abs(files[0] - latest[0]) > timedelta(minutes=5)):
        warnings.append("The separate attachment backup is missing, old or out of step with the database.")
    # Include the last older file so a gap crossing the window is visible.
    pairs = [(a, b) for a, b in zip(versions, versions[1:]) if b[0] >= now - WINDOW]
    gaps = [(b[0] - a[0], b[0]) for a, b in pairs if b[0] - a[0] >= STALE]
    drops = [(1 - b[1] / a[1], b[0]) for a, b in pairs if b[1] * 100 <= a[1] * 85]
    if gaps:
        duration, end = max(gaps)
        hours, minutes = divmod(duration // timedelta(minutes=1), 60)
        warnings.append(f"{len(gaps)} gap(s) of six hours or more. Longest {hours}h {minutes}m, ending {end:%Y-%m-%d %H:%M} UTC.")
    if drops:
        drop, end = max(drops)
        warnings.append(f"{len(drops)} size drop(s) of at least 15%. Largest {drop:.1%} on {end:%Y-%m-%d %H:%M} UTC.")
    return len(recent), warnings


def inspect(client, settings, media, legacy=False):
    bucket = settings.get("R2_BUCKET") or (media if legacy else "")
    if not bucket or (not legacy and bucket == media):
        raise Unverified
    if not verify(client, settings, media):
        raise Unverified
    healthy = True
    now = datetime.now(timezone.utc)
    for service, label in SERVICES.items():
        prefix = f"{service}-backup/" if legacy else f"sealed-v1/{service}/"
        count, alerts = history(listing(client, settings, bucket, prefix), now, legacy,
                                separate_files=legacy and service == "mattermost")
        print(f"{label} · {count} dated copies in 14 days")
        for alert in alerts:
            print(f"  Review needed. {alert}")
        if alerts:
            healthy = False
    return healthy


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--legacy", action="store_true", help="Check the earlier unsealed folders only.")
    args = parser.parse_args()
    try:
        config = tomllib.loads((ROOT / "worker/wrangler.toml").read_text())
        media, = (x["bucket_name"] for x in config["r2_buckets"] if x["binding"] == "MEDIA")
        settings = {**dotenv_values(ROOT / ".env", interpolate=False), **os.environ}
        with httpx.Client(trust_env=False) as client:
            healthy = inspect(client, settings, media, args.legacy)
    except (Unverified, httpx.HTTPError, OSError, ValueError, KeyError, TypeError, OverflowError):
        sys.exit("History check incomplete. Confirm private storage, folder format and list permissions.")
    print("Only times and sizes checked. A warning cannot prove data loss. A pass cannot prove recovery.")
    if not healthy:
        sys.exit("Review the backup history before any restart or replacement.")


if __name__ == "__main__":
    main()
