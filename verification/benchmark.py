"""Synthetic regression set. Compares decision rules on the same observations.

The published cases are development checks. They are not a blind evaluation of
real agencies or a performance comparison with an independent commercial system.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import statistics
import subprocess
import time
from pathlib import Path

from . import DISPLAY_WIDTHS, PROTOCOL, RECEIPT_POLICY, RUNNER_VERSION, STABLE_MS, WIDTHS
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
        raise Stopped(
            "Missing sibling checker. Omit --checker to run without that optional baseline."
        )
    process = subprocess.run(
        [
            "node",
            str(ROOT / "worker/scripts/compare-markup.mjs"),
            str(product.resolve()),
        ],
        input=json.dumps({case: page_html(case) for case, *_ in CASES}),
        text=True,
        capture_output=True,
        timeout=30,
        check=True,
    )
    return json.loads(process.stdout)


def accessibility(browser, case: str) -> dict:
    """Use isolated static copies so the accessibility rule engine cannot submit."""
    result = {}
    for width in WIDTHS:
        page = browser.new_page(
            viewport={"width": width, "height": 844}, service_workers="block"
        )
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
    discovery = any(
        p["browser"]["signal"] in ("unavailable", "outside_scope", "version_mismatch", "visibility_unknown",
                                    "contrast_unknown", "unsupported_form", "layout_review")
        for p in checks
    )
    simple = (
        "blocked"
        if violations or not ui
        else "unknown"
        if not observed
        else "verified"
        if delivered
        else "blocked"
    )
    out = {
        "ui_confirmation": "verified" if ui else "unknown" if discovery else "blocked",
        "receipt_alone": "unknown"
        if not observed
        else "verified"
        if delivered
        else "blocked",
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
        "false_approval": [
            sum(r["decision"][method] == "verified" for r in broken),
            len(broken),
        ],
        "false_alarm": [
            sum(r["decision"][method] == "blocked" for r in good),
            len(good),
        ],
        "conclusive_labeled": [
            sum(r["decision"][method] != "unknown" for r in valid),
            len(valid),
        ],
        "unknown_all": [len(unknown), len(rows)],
        "unjustified_pass": [
            sum(r["decision"][method] == "verified" for r in rows if r not in valid),
            len(rows) - len(valid),
        ],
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
                        observe(
                            f.client("receiver"),
                            issue,
                            f.inbox,
                            f.site.sink_key,
                            "qa-list",
                        )
                        review = f.client("reviewer").get("review", issue)
                        if review.get("receiptPolicy") != RECEIPT_POLICY:
                            raise Stopped("Every benchmark decision must use the paired observer.")
                        elapsed = round(1000 * (time.monotonic() - started))
                        axe = accessibility(browser, case)
                        submitted = f.site.observed_requests - before
                        candidates = rules(review["probes"], axe, scores.get(case))
                        decisions = {**candidates, "journey": review["status"]}
                        rows.append(
                            {
                                "case": case,
                                "attempt": n + 1,
                                "family": group,
                                "truth": truth,
                                "expected": expected,
                                "decision": decisions,
                                "submissions": submitted,
                                "static": scores.get(case),
                                "axe": axe,
                                "checks": review["checks"],
                                "elapsed_ms": elapsed,
                            }
                        )
            engine = browser.version
        finally:
            browser.close()
    failures = [
        r["case"]
        for r in rows
        if r["expected"] != r["decision"]["journey"]
        or (r["truth"] == "out_of_scope" and r["submissions"])
        or r["submissions"] > 2
    ]
    return {
        "classification": "synthetic regression only",
        "protocol": PROTOCOL,
        "runner": RUNNER_VERSION,
        "observation_policy": RECEIPT_POLICY,
        "chromium": engine,
        "cases_digest": checksum(CASES),
        "attempts": len(rows),
        "unique_cases": len(CASES),
        "external_clients": 0,
        "human_reviews": 0,
        "failed_expectations": failures,
        "median_journey_ms": statistics.median(r["elapsed_ms"] for r in rows),
        "per_method": {name: measures(rows, name) for name in rows[0]["decision"]},
        "rows": rows,
    }


PUBLIC_METHODS = (
    "ui_confirmation",
    "receipt_alone",
    "axe_alone",
    "fixed_ui_axe_receipt",
    "score_drop",
    "journey",
)


def checker_revision(product: Path) -> str:
    """Pin a clean companion source tree. The release snapshot has no live data input."""

    def git(*args):
        return subprocess.run(
            ["git", "-C", str(product.resolve()), *args],
            text=True,
            capture_output=True,
            check=True,
            timeout=10,
        ).stdout.strip()

    if git("status", "--porcelain", "--", "src", "package.json", "worker.js"):
        raise Stopped(
            "Review changes in the checker and commit the tested source before preparing a snapshot."
        )
    return git("rev-parse", "HEAD")


def public_snapshot(result: dict, revision: str) -> dict:
    """Select only fixed, synthetic fields. Fail if the repetitions disagree."""

    def require(condition):
        if not condition:
            raise Stopped(
                "Incomplete, inconsistent or unexpected synthetic results. Keep the private observations for investigation."
            )

    def identifier(value):
        require(isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_.-]{1,48}", value))
        return value

    def codes(values):
        require(isinstance(values, list))
        return [identifier(v) for v in values]

    require(re.fullmatch(r"[a-f0-9]{40}", revision))
    require(
        result["classification"] == "synthetic regression only"
        and result["protocol"] == PROTOCOL
        and result.get("observation_policy") == RECEIPT_POLICY
    )
    require(
        result["runner"] == RUNNER_VERSION and result["cases_digest"] == checksum(CASES)
    )
    require(
        result["external_clients"] == result["human_reviews"] == 0
        and result["failed_expectations"] == []
    )
    require(
        result["unique_cases"] == len(CASES)
        and result["attempts"] == len(result["rows"]) == 3 * len(CASES)
    )
    require(re.fullmatch(r"\d+(?:\.\d+){1,3}", result["chromium"]))
    clean, timings = [], []
    for n, row in enumerate(result["rows"]):
        case, family, truth, expected = CASES[n % len(CASES)]
        require(
            [row["case"], row["family"], row["truth"], row["expected"]]
            == [case, family, truth, expected]
        )
        require(
            row["attempt"] == n // len(CASES) + 1
            and row["decision"]["journey"] == expected
        )
        require(set(row["decision"]) == set(PUBLIC_METHODS))
        require(
            all(
                v in {"verified", "blocked", "unknown"}
                for v in row["decision"].values()
            )
        )
        require(type(row["submissions"]) is int and 0 <= row["submissions"] <= 2)
        require(truth != "out_of_scope" or row["submissions"] == 0)
        require(type(row["elapsed_ms"]) is int and row["elapsed_ms"] >= 0)
        timings.append(row["elapsed_ms"])
        scan = row["static"]
        require(
            type(scan["score"]) is int
            and 0 <= scan["score"] <= 100
            and type(scan["scoreDropped"]) is bool
        )
        require([c["width"] for c in row["checks"]] == list(WIDTHS))
        for check in row["checks"]:
            if check["result"] == "layout_review":
                require(type(check.get("reviewWidth")) is int and check["reviewWidth"] in DISPLAY_WIDTHS)
            else:
                require("reviewWidth" not in check)
        axe = {}
        for width in WIDTHS:
            obs = row["axe"].get(width) or row["axe"].get(str(width))
            require(obs and re.fullmatch(r"\d+\.\d+\.\d+", obs["version"]))
            axe[str(width)] = {
                "version": obs["version"],
                "violations": codes(obs["violations"]),
                "incomplete": codes(obs["incomplete"]),
            }
        clean.append(
            {
                "case": case,
                "family": family,
                "truth": truth,
                "decision": {k: row["decision"][k] for k in PUBLIC_METHODS},
                "submissions": row["submissions"],
                "static": {
                    "score": scan["score"],
                    "rules": codes(scan["rules"]),
                    "scoreDropped": scan["scoreDropped"],
                },
                "axe": axe,
                "checks": [
                    {"width": c["width"], "result": identifier(c["result"]),
                     **({"reviewWidth": c["reviewWidth"]} if "reviewWidth" in c else {})}
                    for c in row["checks"]
                ],
            }
        )
    first = clean[: len(CASES)]
    require(first * 3 == clean)
    return {
        **{
            k: result[k]
            for k in (
                "classification",
                "protocol",
                "runner",
                "observation_policy",
                "chromium",
                "cases_digest",
                "unique_cases",
                "external_clients",
                "human_reviews",
            )
        },
        "checker_revision": revision,
        "display_only_widths": list(DISPLAY_WIDTHS),
        "confirmation_ms": STABLE_MS,
        "repeats": 3,
        "counts_per_run": {name: measures(first, name) for name in PUBLIC_METHODS},
        "timing": {
            "scope": "Local journey and observation window only. Excludes static baselines and setup.",
            "attempts": len(timings),
            "median_ms": statistics.median(timings),
            "p90_ms": sorted(timings)[math.ceil(len(timings) * 0.9) - 1],
        },
        "one_run": first,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--checker", type=Path, help="Optional local checkout of the companion checker"
    )
    parser.add_argument("--repeat", type=int, choices=range(1, 6), default=1)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--public-snapshot",
        type=Path,
        help="New local JSON file. Requires a pinned checker and three identical repetitions.",
    )
    args = parser.parse_args()
    if args.public_snapshot and (not args.checker or args.repeat != 3):
        parser.error("--public-snapshot requires --checker and --repeat 3")
    revision = checker_revision(args.checker) if args.public_snapshot else None
    result = benchmark(args.checker, args.repeat)
    private_file(args.output, json.dumps(result, ensure_ascii=False, indent=2))
    print(json.dumps({k: v for k, v in result.items() if k != "rows"}, indent=2))
    if result["failed_expectations"]:
        raise SystemExit(1)

    if args.public_snapshot:
        if checker_revision(args.checker) != revision:
            raise Stopped("The checker revision changed during the comparison.")
        snapshot = public_snapshot(result, revision)
        private_file(
            args.public_snapshot,
            json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n",
        )
