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
