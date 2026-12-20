"""Check release defaults without starting a service or contacting a provider."""
import re
import tomllib
from pathlib import Path

import pytest


OPS = Path(__file__).resolve().parents[2] / "ops"


@pytest.mark.parametrize(
    ("service", "worker", "domain"),
    [
        ("listmonk", "listmonk-stack", "listmonk.lazynext.com"),
        ("postiz", "postiz-stack", "postiz.lazynext.com"),
        ("wordpress", "wordpress-blog", "blog.lazynext.com"),
    ],
)
def test_publish_only_on_the_existing_custom_domain(service, worker, domain):
    config = tomllib.loads((OPS / service / "wrangler.toml").read_text())
    assert config["name"] == worker
    assert config["workers_dev"] is False
    assert config["preview_urls"] is False
    assert config["routes"] == [{"pattern": domain, "custom_domain": True}]


def test_listmonk_startup_does_not_provision_publishing_access():
    service = OPS / "listmonk"
    worker = (service / "src/index.ts").read_text()
    boot = (service / "entrypoint.sh").read_text()
    for setting in ("LISTMONK_API_USER", "LISTMONK_API_TOKEN"):
        assert setting not in worker
        assert setting not in boot
    assert not re.search(r"\b(?:insert\s+into|update|delete\s+from)\s+users\b", boot, re.I)
    # The regular installation and the existing archive protections remain required.
    assert "listmonk --install" in boot
    assert "/opt/r2-restore.sh" in boot
    assert 'REQUIRE_PRIVATE_ARCHIVE: "1"' in worker
    assert '"R2_ARCHIVE_PASSWORD"' in worker
    assert '"RECOVERY_ANCHOR_SHA256"' in worker
