"""Synthetic regression set. Compares decision rules on the same observations.

The published cases are development checks. They are not a blind evaluation of
real agencies or a performance comparison with an independent commercial system.
"""
from __future__ import annotations

import argparse
import json
import statistics
import subprocess
import time
from pathlib import Path

from . import PROTOCOL, RUNNER_VERSION, WIDTHS
from .browser import launch, run_browser
from .fixtures import ROOT, fixture, page_html
from .receipts import observe
from .report import private_file
from .transport import Stopped, checksum

CASES = json.loads(Path(__file__).with_name("cases.json").read_text())
AXE = ROOT / "worker/node_modules/axe-core/axe.min.js"


def static_scores(product: Path | None):
    if product is None:
        return {}
    if not (product / "src/scan_pipeline.js").exists():
        raise Stopped("Missing sibling checker. Omit --checker to run without that optional baseline.")
    process = subprocess.run(
        ["node", str(ROOT / "worker/scripts/compare-markup.mjs"), str(product.resolve())],
        input=json.dumps({case: page_html(case) for case, *_ in CASES}),
        text=True, capture_output=True, timeout=30, check=True,
    )
    return json.loads(process.stdout)


def accessibility(browser, case: str) -> dict:
    """Use isolated static copies so the accessibility rule engine cannot submit."""
    result = {}
    for width in WIDTHS:
        page = browser.new_page(viewport={"width": width, "height": 844}, service_workers="block")
        try:
            page.route("**/*", lambda route: route.abort())
            page.set_content(page_html(case), wait_until="load", timeout=5000)
            page.add_script_tag(path=str(AXE))
            result[width] = page.evaluate("""async () => {
              const r = await axe.run(document);
              return {version: axe.version, violations:r.violations.map(x=>x.id),
                incomplete:r.incomplete.map(x=>x.id)};
            }""")
        finally:
            page.close()
    return result


def rules(checks, axe, static):
    ui = all(x["browser"]["signal"] == "confirmed" for x in checks)
    observed = all(x["receipt"]["available"] for x in checks)
    delivered = observed and all(
        x["receipt"]["matches"] == 1 and x["receipt"]["other"] == 0 for x in checks
    )
    violations = any(a["violations"] for a in axe.values())
    discovery = any(p["browser"]["signal"] in ("unavailable", "outside_scope", "version_mismatch") for p in checks)
    simple = "blocked" if violations or not ui else "unknown" if not observed else "verified" if delivered else "blocked"
    out = {
        "ui_confirmation": "verified" if ui else "unknown" if discovery else "blocked",
        "receipt_alone": "unknown" if not observed else "verified" if delivered else "blocked",
        "axe_alone": "blocked" if violations else "verified",
        "fixed_ui_axe_receipt": "unknown" if discovery else simple,
    }
    if static:
        out["score_drop"] = "blocked" if static["scoreDropped"] else "verified"
    return out


def measures(rows: list[dict], method: str) -> dict:
    broken = [r for r in rows if r["truth"] == "broken"]
    good = [r for r in rows if r["truth"] == "good"]
    unknown = [r for r in rows if r["decision"][method] == "unknown"]
    valid = [r for r in rows if r["truth"] not in {"out_of_scope", "unresolved"}]
    return {
        "false_approval": [sum(r["decision"][method] == "verified" for r in broken), len(broken)],
        "false_alarm": [sum(r["decision"][method] == "blocked" for r in good), len(good)],
        "conclusive_labeled": [sum(r["decision"][method] != "unknown" for r in valid), len(valid)],
        "unknown_all": [len(unknown), len(rows)],
        "unjustified_pass": [sum(r["decision"][method] == "verified" for r in rows if r not in valid), len(rows)-len(valid)],
    }


def benchmark(product=None, repeat=1):
    from playwright.sync_api import sync_playwright

    if not AXE.exists():
        raise Stopped("Run npm ci --prefix worker for the pinned offline rule engine.")
    scores = static_scores(product)
    rows = []
    with sync_playwright() as api:
        browser = launch(api)
        try:
            for n in range(repeat):
                with fixture(limit=len(CASES)) as f:
                    for i, (case, group, truth, expected) in enumerate(CASES):
                        issue = f"C-{i:02d}"
                        f.site.scenario = case
                        f.site.release = f"v{i}"
                        f.site.inbox_online = case != "inbox_offline"
                        f.propose(issue)
                        f.approve(issue, 1)
                        if case == "version_drift":
                            f.site.release += "-changed"
                        before = f.site.observed_requests
                        started = time.monotonic()
                        run_browser(f.client("browser"), issue, f.preview, browser)
                        observe(f.client("receiver"), issue, f.inbox, f.site.sink_key, "qa-list")
                        review = f.client("reviewer").get("review", issue)
                        elapsed = round(1000 * (time.monotonic() - started))
                        axe = accessibility(browser, case)
                        submitted = f.site.observed_requests - before
                        candidates = rules(review["probes"], axe, scores.get(case))
                        decisions = {**candidates, "journey": review["status"]}
                        rows.append({
                            "case": case, "attempt": n + 1, "family": group, "truth": truth, "expected": expected,
                            "decision": decisions, "submissions": submitted, "static": scores.get(case), "axe": axe,
                            "checks": review["checks"], "elapsed_ms": elapsed,
                        })
            engine = browser.version
        finally:
            browser.close()
    failures = [r["case"] for r in rows if r["expected"] != r["decision"]["journey"] or
                (r["truth"] == "out_of_scope" and r["submissions"]) or r["submissions"] > 2]
    return {
        "classification": "synthetic regression only", "protocol": PROTOCOL, "runner": RUNNER_VERSION,
        "chromium": engine, "cases_digest": checksum(CASES), "attempts": len(rows),
        "unique_cases": len(CASES), "external_clients": 0, "human_reviews": 0, "failed_expectations": failures,
        "median_journey_ms": statistics.median(r["elapsed_ms"] for r in rows),
        "per_method": {name: measures(rows, name) for name in rows[0]["decision"]}, "rows": rows,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checker", type=Path, help="Optional local checkout of the companion checker")
    parser.add_argument("--repeat", type=int, choices=range(1, 6), default=1)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    result = benchmark(args.checker, args.repeat)
    private_file(args.output, json.dumps(result, ensure_ascii=False, indent=2))
    print(json.dumps({k: v for k, v in result.items() if k != "rows"}, indent=2))
    if result["failed_expectations"]:
        raise SystemExit(1)
