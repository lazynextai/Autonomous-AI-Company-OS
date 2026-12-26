"""Publish code and static assets only. No routes, secrets, migrations or schedules."""

from __future__ import annotations

import json
import re
import time
import tomllib
from pathlib import Path

import httpx

from .engine import VERSION, Stop, require
from .source import check_ci, clean_env, contents, digest, prepare_code, tool
from .proof import check_manifest, check_site, manifest
from .source import TOP

NAMES = {
    "public": "lazynext-marketing",
    "workspace": "lazynext-workspace",
    "dashboard": "ai-company-dashboard",
}
ORIGINS = {"public": (True, True), "workspace": (False, False), "dashboard": (True, False)}
ROUTES = {
    "dashboard": {
        "COMPANY_API": ("ai-company-os", None),
        "DELIVERY_API": ("lazynext-rehearsal-control", None),
        "WORKSPACE_OWNER": ("lazynext-workspace", "WorkspaceOwner"),
    },
    "workspace": {"RECEIPTS": ("lazynext-rehearsal-control", "WorkspaceReceipts")},
    "public": {},
}


def settings_signature(site, settings):
    base = settings.get("script_runtime", settings)
    bindings = {b["name"]: b for b in settings["bindings"]}
    require(
        len(bindings) == len(settings["bindings"]) and bindings["ASSETS"]["type"] == "assets",
        "Unexpected asset settings.",
    )
    ordinary = {k: b for k, b in bindings.items() if b["type"] != "secret_text"}
    service = {
        k: (b["service"], b.get("entrypoint")) for k, b in ordinary.items() if b["type"] == "service"
    }
    plain = {k: b["text"] for k, b in ordinary.items() if b["type"] == "plain_text"}
    require(
        service == ROUTES[site]
        and all(
            b.get("environment") in (None, "", "production")
            for b in ordinary.values()
            if b["type"] == "service"
        ),
        "Unexpected service link.",
    )
    names = {"ASSETS", *service, *plain}
    if site == "workspace":
        require(
            set(plain) == {"WORKSPACE_MODE", "PRACTICE_BUILD", "WORKSPACE_AI"}
            and plain["WORKSPACE_MODE"] == "prepare"
            and plain["WORKSPACE_AI"] in {"enabled", "disabled"}
            and bindings["AI"]["type"] == "ai"
            and bindings["WORK_DB"]["type"] == "d1",
            "Publishing would change workspace protections.",
        )
        names.update(["AI", "WORK_DB"])
    else:
        require(
            plain == ({"DELIVERY_MODE": "rehearsal"} if site == "dashboard" else {}),
            "Review the installation mode.",
        )
    require(
        set(ordinary) == names and (site == "dashboard" or len(ordinary) == len(bindings)),
        "Review the existing service permissions.",
    )
    return digest(
        {
            "bindings": bindings,
            "date": base["compatibility_date"],
            "flags": sorted(base.get("compatibility_flags", [])),
            "usage": base.get("usage_model", "standard"),
        }
    )


def configuration(root, site, settings):
    """Reconstruct only the private workspace binding from the running service."""
    name = NAMES[site]
    directory = root / ("marketing" if site == "public" else site)
    if site == "workspace":
        path = root.parent / "private-workspace.json"
        bindings = {b["name"]: b for b in settings["bindings"]}
        config = {
            "name": name,
            "main": str(root / "worker/src/workspace-worker.ts"),
            "compatibility_date": settings["compatibility_date"],
            "workers_dev": False,
            "preview_urls": False,
            "vars": {k: b["text"] for k, b in bindings.items() if b["type"] == "plain_text"},
            "ai": {"binding": "AI"},
            "assets": {
                "directory": str(directory / "public"),
                "binding": "ASSETS",
                "run_worker_first": True,
            },
            "d1_databases": [
                {
                    "database_id": bindings["WORK_DB"]["database_id"],
                    "binding": "WORK_DB",
                    "database_name": "lazynext-workspace-private",
                }
            ],
            "services": [
                {
                    "binding": "RECEIPTS",
                    "service": ROUTES[site]["RECEIPTS"][0],
                    "entrypoint": "WorkspaceReceipts",
                }
            ],
        }
        path.write_text(json.dumps(config))
    else:
        path = directory / "wrangler.toml"
        config = tomllib.loads(path.read_text())
        require(
            set(config)
            <= {
                "name",
                "main",
                "assets",
                "vars",
                "compatibility_date",
                "compatibility_flags",
                "services",
                "preview_urls",
            }
            and config["name"] == name,
            "Only ordinary software releases are allowed.",
        )
        main = ".open-next/worker.js" if site == "dashboard" else "./src/index.js"
        folder = ".open-next/assets" if site == "dashboard" else "./public"
        require(
            config["main"] == main
            and config["assets"]["directory"] == folder
            and config["assets"]["binding"] == "ASSETS"
            and config["assets"].get("run_worker_first", False) == (site == "public")
            and config.get("preview_urls", True) == (site == "public"),
            "Check the site configuration.",
        )
        require(
            {s["binding"]: (s["service"], s.get("entrypoint")) for s in config.get("services", [])}
            == ROUTES[site]
            and config.get("vars", {})
            == {b["name"]: b["text"] for b in settings["bindings"] if b["type"] == "plain_text"},
            "A service or setting changed.",
        )
    require(
        config["compatibility_date"] == settings["compatibility_date"]
        and sorted(config.get("compatibility_flags", []))
        == sorted(settings.get("compatibility_flags", [])),
        "The hosting runtime has changed.",
    )
    return directory, path


class Cloud:
    def __init__(self, settings, root: Path, revision: str, client: httpx.Client):
        self.account = settings["CLOUDFLARE_ACCOUNT_ID"]
        self.token = settings["CLOUDFLARE_DEPLOY_TOKEN"]
        self.session = settings["DASHBOARD_SESSION_TOKEN"]
        require(
            re.fullmatch("[0-9a-f]{32}", self.account) and self.token and self.session,
            "Check release access.",
        )
        self.client, self.revision, self.root = client, revision, root
        self.prepared = {}
        self.assets = {}
        self.project_hash = None
        self.initial = True

    def request(self, site, tail, body=None):
        url = f"https://api.cloudflare.com/client/v4/accounts/{self.account}/workers/scripts/{NAMES[site]}/{tail}"
        for delay in [0, 1, 2] if body is None else [0]:
            if delay:
                time.sleep(delay)
            try:
                response = self.client.request(
                    "GET" if body is None else "POST",
                    url,
                    headers={"Authorization": "Bearer " + self.token},
                    json=body,
                    follow_redirects=False,
                )
                if response.status_code >= 500:
                    continue
                require(response.status_code in (200, 201), "Hosting service did not confirm the request.")
                data = response.json()
                require(data.get("success") is True, "Hosting service declined the request.")
                return data["result"]
            except (httpx.HTTPError, ValueError):
                continue
        raise Stop("Hosting response could not be confirmed.")

    def approve_source(self, revision):
        require(self.revision == revision, "The planned revision changed.")
        check_ci(revision, attempts=81 if self.initial else 1)
        self.initial = False

    def snapshot(self, site):
        dep = self.request(site, "deployments")["deployments"][0]["versions"]
        require(
            len(dep) == 1 and dep[0]["percentage"] == 100 and VERSION.fullmatch(dep[0]["version_id"]),
            "Wait for the existing rollout to finish.",
        )
        enabled, previews = ORIGINS[site]
        require(
            self.request(site, "subdomain") == {"enabled": enabled, "previews_enabled": previews}
            and self.request(site, "schedules")["schedules"] == [],
            "Check the address and background settings.",
        )
        return dep[0]["version_id"], settings_signature(site, self.request(site, "settings"))

    def validate(self, site, version, signature):
        require(VERSION.fullmatch(version), "Unexpected version reference.")
        v = self.request(site, "versions/" + version)
        require(
            v["id"] == version and settings_signature(site, v["resources"]) == signature,
            "The stored version has different permissions or settings.",
        )

    def bundle(self, site):
        folder = self.root / ("marketing" if site == "public" else site)
        areas = (
            [folder / ".open-next"]
            if site == "dashboard"
            else [folder / "public", self.root / ("worker/src" if site == "workspace" else "marketing/src")]
        )
        _, config, _ = self.prepared[site]
        return digest([config.read_bytes().hex(), *(contents(p) for p in areas)])

    def command(self, site):
        base = self.root / ("dashboard" if site == "dashboard" else "worker")
        return [
            str(base / "node_modules/.bin/wrangler"),
            "versions",
            "upload",
            "--config",
            str(self.prepared[site][1]),
        ]

    def prepare(self, sites):
        print("Building a clean copy and running tests.", flush=True)
        snapshot = prepare_code(self.revision, sites, self.root)
        self.project_hash = digest(json.loads(snapshot)) if snapshot is not None else None
        for site in sites:
            settings = self.request(site, "settings")
            settings_signature(site, settings)
            folder, config = configuration(self.root, site, settings)
            self.prepared[site] = (folder, config, None)
            before = self.bundle(site)
            dry = self.root.parent / ("bundle-" + site)
            tool([*self.command(site), "--dry-run", "--outdir", str(dry)], folder, timeout=360)
            require(
                any(dry.rglob("*.js")) and before == self.bundle(site), "Build changed during preflight."
            )
            if site == "dashboard":
                require(snapshot, "The public project copy is missing.")
                print("Checking the saved project overview privately.", flush=True)
                tool(
                    ["node", "scripts/check-project-copy.mjs", str(dry / "worker.js"), self.revision],
                    self.root / "worker",
                    env=clean_env(EXPECTED_PUBLIC_COPY=snapshot),
                )
                require(before == self.bundle(site), "The tested release changed.")
            self.prepared[site] = (folder, config, before)
            self.assets[site] = manifest(site, self.root)
            check_manifest(site, self.assets[site], self.root)
        return self.project_hash

    def upload(self, site):
        folder, _, expected = self.prepared[site]
        require(self.bundle(site) == expected, "Files changed after testing.")
        # Only this authenticated upload receives a deployment credential.
        # No deploy command, preview alias, remote build hook or migration.
        output = tool(
            [*self.command(site), "--message", "Lazynext " + self.revision],
            folder,
            timeout=600,
            env=clean_env(CLOUDFLARE_ACCOUNT_ID=self.account, CLOUDFLARE_API_TOKEN=self.token),
        )
        ids = re.findall(r"Worker Version ID:\s*([0-9a-f-]{36})", output)
        require(len(ids) == 1 and self.bundle(site) == expected, "Could not confirm exactly one new build.")
        return ids[0]

    def promote(self, site, version):
        require(VERSION.fullmatch(version), "Invalid version for publication.")
        # Never change a trigger, route or binding. Restore uses the same API.
        self.request(
            site,
            "deployments",
            {
                "strategy": "percentage",
                "versions": [{"version_id": version, "percentage": 100}],
            },
        )

    def check(self, site, revision):
        if site == "dashboard" and revision:
            require(self.project_hash, "The public project copy is missing.")
        return check_site(
            self.client, site, revision, self.root, self.session, identities=self.assets.get(site),
            project_hash=self.project_hash if site == "dashboard" and revision else None,
        )

    def recheck(self, site, revision, stored, *, project_hash=None):
        check_manifest(site, stored, TOP)
        require(
            project_hash is None
            or (site == "dashboard" and isinstance(project_hash, str) and re.fullmatch("[a-f0-9]{64}", project_hash)),
            "Invalid public project fingerprint.",
        )
        return check_site(
            self.client, site, revision, TOP, self.session, identities=stored, project_hash=project_hash
        )
