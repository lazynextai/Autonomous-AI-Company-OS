"""Guard active descriptions separately from historical evidence and provider IDs."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_active_surfaces_use_the_current_offer():
    current = [
        "README.md", "docs/marketing_strategy.md", "docs/pricing-strategy.md",
        "marketing/content/first-wave.md", "dashboard/README.md", "dashboard/app/login/page.tsx",
        "dashboard/app/signup/page.tsx", "dashboard/public/manifest.webmanifest",
        "dashboard/app/layout.tsx", "dashboard/app/api/copilot/route.ts", "extension/manifest.json",
        "worker/src/widget.ts", "worker/src/root.ts", "worker/src/openapi.ts",
        "worker/src/a2a.ts", "worker/src/mcp.ts", "scripts/weekly_digest.py",
    ]
    current += [str(p.relative_to(ROOT)) for p in (ROOT / "marketing/public").glob("*.html")]
    for path in current:
        copy = (ROOT / path).read_text().lower()
        for retired in ("autonomous ai company", "company that builds itself", "13 agents that",
                        "join the waitlist", "join our waitlist", "$49/month", "$9/month"):
            assert retired not in copy, (path, retired)
    for path in ["README.md", "docs/pricing-strategy.md", "marketing/public/index.html",
                 "marketing/public/pricing.html", "marketing/public/llms.txt"]:
        copy = (ROOT / path).read_text().lower()
        assert "$450" in copy and "30 days" in copy and "proposed" in copy, path


def test_retired_promo_links_show_the_current_review():
    public = ROOT / "marketing/public"
    assert (public / "og.png").read_bytes() == (public / "signup-review.png").read_bytes()
    assert json.loads((public / "sample.json").read_text())["receiptPolicy"] == "pair/1"
    assert "/replay" in (ROOT / "dashboard/app/signup/page.tsx").read_text()
    assert "/signup" not in (ROOT / "dashboard/app/login/page.tsx").read_text()


def test_the_public_guide_keeps_company_setup_and_access_counts_separate():
    intro = (ROOT / "README.md").read_text()
    assert "What counts as evidence" in intro
    assert "saved test address" in intro and "docs/company-operations.md" in intro
    assert "## System architecture" in intro
    assert "make worker-deploy" not in intro
    assert "### Required Environment Variables" not in intro
    operations = (ROOT / "docs/company-operations.md").read_text()
    assert "connector-readiness.md" in operations and "ops/history-drive/README.md" in operations
    for text in (operations, intro):
        assert "credential-present" not in text
        assert "optional TOTP" not in text


def test_project_locations_for_the_checker_listing_and_company_go_client():
    listing = json.loads((ROOT / "ops/mcp-registry/server.json").read_text())
    assert listing["repository"]["url"] == "https://github.com/lazynextai/accessibility-checker"
    assert listing["name"] == "com.lazynext/accessibility-checker"
    assert listing["remotes"] == [{"type": "streamable-http", "url": "https://api.lazynext.com/mcp"}]
    assert "authorized public pages" in listing["description"]
    assert len(listing["description"]) <= 100
    module = "github.com/lazynextai/Autonomous-AI-Company-OS/sdk/go"
    assert (ROOT / "sdk/go/go.mod").read_text().splitlines()[0] == f"module {module}"
    assert f'"{module}"' in (ROOT / "sdk/go/README.md").read_text()
