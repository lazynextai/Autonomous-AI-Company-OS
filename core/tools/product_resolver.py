"""Find the existing checker checkout without creating a project or a remote."""

import subprocess
from pathlib import Path
from typing import Optional

import structlog

from core.config import get_settings
from core.operations.offering import COMPANION

logger = structlog.get_logger(__name__)


def _existing_checker(url: object) -> bool:
    if not isinstance(url, str):
        return False
    target = url.lower().removesuffix("/").removesuffix(".git")
    for host in ("https://github.com/", "git@github.com:", "ssh://git@github.com/"):
        if target.startswith(host):
            return target[len(host):] in {
                COMPANION["repository"],
                "lazynext-ai/accessibility-checker",
                "lazynext-platform/accessibility-checker",
            }
    return False


async def get_product_project_dir(company_brain) -> Optional[Path]:
    """Only the maintenance record may select the pre-existing companion.

    Never create a blank project on a missing record, database outage or
    unknown product. The main review platform has a separate release process.
    """
    try:
        brain = await company_brain.get()
        if (brain.product_name or "").strip().casefold() != COMPANION["name"].casefold():
            return None
        if not isinstance(brain.live_urls, dict) or not _existing_checker(brain.live_urls.get("repo")):
            return None
        folder = Path(get_settings().products_base_dir).resolve() / COMPANION["folder"]
        if not (folder / ".git").exists():
            return None
        for options in (["--all"], ["--push", "--all"]):
            result = subprocess.run(
                ["git", "remote", "get-url", *options, "origin"],
                cwd=folder, capture_output=True, text=True, timeout=5, check=True,
            )
            origins = result.stdout.splitlines()
            if len(origins) != 1 or not _existing_checker(origins[0]):
                return None
        return folder
    except Exception as exc:
        # Do not expose paths, credentials or remote values in operation logs.
        logger.warning("product_resolver_held", reason=type(exc).__name__)
        return None
