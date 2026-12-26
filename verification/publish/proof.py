"""Fixed, read-only post-release checks. No form, checkout or company job is started."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from hashlib import sha256
import re
import subprocess
import time

import httpx

from .engine import REV, Stop, require
from .source import TOP, clean_env, digest

HOSTS = {
    "dashboard": "https://dashboard.lazynext.com",
    "public": "https://lazynext.com",
    "workspace": "https://workspace.lazynext.com",
}
PRIVATE = {"observer.txt", "monthly.txt", "decisions.txt"}

# Only this built-in query may exercise the owner reader. A release record
# cannot choose an authenticated destination or select a local file.
SAMPLE = "worker/src/workspace/receipts.ts"
READER = "/api/code?view=file&path=" + SAMPLE.replace("/", "%2F")
PROJECT = "/api/code?view=release"


def approved_sample(revision: str) -> bytes:
    # The Mac may have a different branch or private local edits at recheck.
    require(REV.fullmatch(revision), "Check the source version.")
    try:
        data = subprocess.run(
            ["git", "--no-replace-objects", "cat-file", "blob", revision + ":" + SAMPLE],
            cwd=TOP,
            env=clean_env(),
            stdin=subprocess.DEVNULL,
            capture_output=True,
            timeout=15,
            check=True,
        ).stdout
    except (OSError, subprocess.SubprocessError):
        raise Stop("The approved public source file is missing. Check the local Git history.") from None
    require(0 < len(data) <= 96000, "The source sample must fit the dashboard reader.")
    return data


def matches(data, expected, route):
    return matches_hash(data, sha256(expected).hexdigest(), route)


def matches_hash(data, expected, route):
    if sha256(data).hexdigest() == expected:
        return True
    marker = b"# END Cloudflare Managed Content"
    return (
        route == "/robots.txt"
        and data.count(marker) == 1
        and sha256(data.split(marker)[1].lstrip(b"\r\n")).hexdigest() == expected
    )


def files(site: str, root: Path):
    if site == "dashboard":
        base = root / "dashboard/.open-next/assets"
        # Check chunks and the icons, manifest, and robots policy. BUILD_ID
        # and host instructions are deployment metadata, never public proof.
        paths = [
            *(base / "_next/static").rglob("*"),
            *(p for p in base.iterdir() if p.is_file() and p.name != "BUILD_ID"),
        ]
    else:
        base = root / ("workspace" if site == "workspace" else "marketing") / "public"
        paths = base.rglob("*")
    routes = {}
    for source in paths:
        if not source.is_file() or source.name in {
            "_headers",
            "_redirects",
            ".DS_Store",
        }:
            continue
        if site == "workspace" and source.name in PRIVATE:
            continue
        path = "/" + source.relative_to(base).as_posix()
        require(
            re.fullmatch(r"/[a-zA-Z0-9_.,+@/()~\[\]%-]+", path)
            and (
                not any(s.startswith(".") for s in path.split("/"))
                or (site == "public" and path == "/.well-known/security.txt")
            ),
            "Unexpected asset route.",
        )
        if path.endswith("/index.html"):
            path = path[:-10]
        elif path.endswith(".html"):
            path = path[:-5]
        require(path not in routes, "Duplicate asset route.")
        routes[path] = source
    require(bool(routes), "No release files available to check.")
    return routes


def manifest(site, root):
    return {p: sha256(f.read_bytes()).hexdigest() for p, f in files(site, root).items()}


def check_manifest(site, saved, source):
    # An editable receipt never gets to supply arbitrary destinations. Only
    # public assets are fetched, with no credentials and no redirects.
    require(
        site in HOSTS and isinstance(saved, dict) and 0 < len(saved) <= 400,
        "Choose an original release record.",
    )
    for path, value in saved.items():
        require(
            isinstance(path, str) and isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value),
            "File checks are missing or invalid.",
        )
    if site == "dashboard":
        icons = {
            "/favicon.ico",
            "/apple-touch-icon.png",
            "/icon-192.png",
            "/icon-512.png",
            "/robots.txt",
            "/manifest.webmanifest",
        }
        require(
            icons.issubset(saved)
            and len(saved) > len(icons)
            and all(
                path in icons
                or (
                    re.fullmatch(
                        r"/_next/static/(?:[a-zA-Z0-9_+@~.()-]+/)*[a-zA-Z0-9_+@~.()-]+\.(js|css|woff2|txt|png|jpg|svg|webp|ico)",
                        path,
                    )
                    and not any(part.startswith(".") for part in path.split("/"))
                )
                for path in saved
            ),
            "Check the dashboard file list.",
        )
    else:
        require(
            set(saved) == set(files(site, source)), "Update the local public files to check this version."
        )


def check_site(
    client, site: str, revision: str | None, root: Path, session: str, sleep=time.sleep, *, identities=None,
    project_hash=None,
):
    origin = HOSTS[site]

    def get(path, owner=False, html=False):
        headers = {
            "Cache-Control": "no-cache",
            "Accept": "text/html" if html else "*/*",
        }
        if owner:
            require(
                site == "dashboard"
                and path
                in {
                    "/workspace",
                    "/studio",
                    "/deployments",
                    "/checkout-test",
                    "/api/release",
                    "/api/studio",
                    READER,
                    PROJECT,
                },
                "Invalid dashboard check.",
            )
            headers["Cookie"] = "lazynext_session=" + session
        return client.get(origin + path, headers=headers, follow_redirects=False)

    def wait(action):
        for delay in [0, 1, 2, 4, 6, 10]:
            if delay:
                sleep(delay)
            try:
                if action():
                    return True
            except (ValueError, httpx.HTTPError):
                continue
        return False

    def locked(path):
        r = get(path)
        return r.status_code in (302, 303, 307, 308) and "/login" in r.headers.get("location", "")

    def allowed(path):
        r = get(path, True, True)
        cache = [x.strip().lower() for x in r.headers.get("cache-control", "").split(",")]
        return (
            r.status_code == 200
            and "noindex" in r.headers.get("x-robots-tag", "")
            and "no-store" in cache
            and "private" in cache
            and "text/html" in r.headers.get("content-type", "")
        )

    def reader(expected):
        r = get(READER, True)
        cache = {s.strip().lower() for s in r.headers.get("cache-control", "").split(",")}
        return (
            r.status_code == 200
            and {"private", "no-store"}.issubset(cache)
            and r.headers.get("content-type", "").split(";")[0].strip().lower() == "text/plain"
            and r.content == expected
        )

    def project():
        r = get(PROJECT, True)
        cache = {s.strip().lower() for s in r.headers.get("cache-control", "").split(",")}
        return (
            r.status_code == 200
            and {"private", "no-store"}.issubset(cache)
            and r.headers.get("content-type", "").split(";")[0].lower() == "application/json"
            and 0 < len(r.content) <= 48000
            and digest(r.json()) == project_hash
        )

    def stamp():
        r = get("/api/release", True)
        return (
            r.status_code == 200
            and "no-store" in r.headers.get("cache-control", "")
            and r.json().get("revision") == revision
        )

    if site == "dashboard":
        checks = [
            lambda: allowed("/workspace"),
            lambda: locked("/workspace"),
            lambda: get("/api/billing").status_code == 401,
            lambda: get("/login").status_code == 200,
        ]
        if revision:
            for item in ("/studio", "/checkout-test", "/deployments"):
                checks.extend([lambda p=item: locked(p), lambda p=item: allowed(p)])
            checks.extend(
                [
                    stamp,
                    lambda: get("/api/release").status_code == 401,
                    lambda: get("/api/code?view=list").status_code == 401,
                    lambda: get("/api/studio").status_code == 401,
                ]
            )
            checks.append(lambda: get("/api/studio", True).json().get("maximum") == 10)
    elif site == "workspace":
        checks = [
            lambda: get("/api/availability").json() == {"mode": "prepare"},
            lambda: get("/api/home").status_code == 401,
            lambda: "noindex" in get("/").headers.get("x-robots-tag", ""),
        ]
        for name in PRIVATE:
            checks += [
                lambda p=name: get("/" + p).status_code == 404,
                lambda p=name: get("/api/tools/" + p[:-4]).status_code == 401,
            ]
    else:
        checks = [
            lambda: get("/", html=True).status_code == 200,
            lambda: b'id="quick-run"' in get("/practice", html=True).content,
            lambda: b'id="saved-order"' in get("/retry", html=True).content,
        ]
        if revision:
            checks.append(lambda: b'id="test-shop"' in get("/practice", html=True).content)
    for i, check in enumerate(checks):
        require(wait(check), f"{site} access or version check {i + 1} failed.")
    if revision is None:
        return len(checks)
    if site == "dashboard":
        sample = approved_sample(revision)
        require(wait(lambda: get(READER).status_code == 401), "Check signed-out access to the source reader.")
        require(wait(lambda: reader(sample)), "The dashboard could not read the approved public source file.")
        if project_hash is not None:
            require(wait(lambda: get(PROJECT).status_code == 401), "Check signed-out access to project details.")
            require(wait(project), "The project details differ from the approved public copy.")
    routes = manifest(site, root) if identities is None else identities

    def load(path):
        def check():
            response = get(path, html=not Path(path).suffix)
            return response.status_code == 200 and matches_hash(response.content, routes[path], path)

        return wait(check)

    with ThreadPoolExecutor(max_workers=5) as pool:
        for path, ok in zip(routes, pool.map(load, routes), strict=True):
            if not ok:
                pool.shutdown(wait=True, cancel_futures=True)
                raise Stop(f"The published {site} file did not match the tested file at {path}.")
    return len(routes)
