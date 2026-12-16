"""Two isolated synthetic inbox mappings. Never opens a real preview or customer inbox."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

from . import WIDTHS
from .browser import launch, run_browser
from .fixtures import reference_fixture
from .receipts import observe
from .report import handover, private_file, verify
from .transport import Stopped


def run(output: Path) -> dict:
    """Capture only the static acknowledgement panel of the local demonstration."""
    from playwright.sync_api import sync_playwright

    output.mkdir(parents=True, mode=0o700)
    sample = {
        "scope": "Two separate synthetic installations of the preview adapter",
        "customers": 0,
        "reviewers": 0,
        "cases": [],
    }
    with sync_playwright() as api:
        browser = launch(api)
        try:
            for name, mapping, expected in (
                ("wrong", "other-list", "blocked"),
                ("matched", "qa-list", "verified"),
            ):
                with reference_fixture(mapping) as f:
                    issue = "DEMO-01"
                    images = {}

                    def panel(
                        page, width, *, images=images, name=name, origin=f.preview
                    ):
                        main = page.get_by_role("main")
                        # Deliberately stricter than a generic screenshot. Only this
                        # exact static acknowledgement is approved for the fixture.
                        text = " ".join(main.inner_text().split())
                        if text != (
                            "LAZYNEXT / PRIVATE REHEARSAL Test newsletter This form accepts synthetic addresses. "
                            "No person will receive email. Subscribed The independent observer must still confirm the test record."
                        ):
                            raise Stopped(
                                "Unrecognized rehearsal page. No screenshot recorded."
                            )
                        if (
                            main.locator(
                                "img,iframe,input,video,canvas,svg,object"
                            ).count()
                            or page.url != origin + "/_lazynext/submit/newsletter"
                        ):
                            raise Stopped(
                                "Unexpected preview content. No screenshot recorded."
                            )
                        data = main.screenshot(
                            type="png", animations="disabled", scale="css"
                        )
                        images[width] = hashlib.sha256(data).hexdigest()
                        with (output / f"{name}-{width}.png").open("xb") as file:
                            file.write(data)
                        (output / f"{name}-{width}.png").chmod(0o600)

                    f.propose(issue)
                    f.approve(issue, 1)
                    observations = run_browser(
                        f.client("browser"),
                        issue,
                        f.preview,
                        browser,
                        capture_fixture=panel,
                    )
                    receipts = observe(
                        f.client("receiver"), issue, f.inbox, f.site.sink_key, "qa-list"
                    )
                    evidence = f.client("operator").get("export", issue)
                    latest = verify(evidence, evidence["head"])[-1]
                    if latest["status"] != expected or set(images) != set(WIDTHS):
                        raise Stopped(f"Unexpected local preview verdict for {name}.")
                    private_file(output / f"{name}.html", handover(evidence))
                    sample["cases"].append(
                        {
                            "case": name,
                            "status": expected,
                            "browser": observations["browser"],
                            "confirmation_images": images,
                            "receipts": receipts["receipts"],
                        }
                    )
        finally:
            browser.close()
    sample["same_visible_result"] = (
        sample["cases"][0]["confirmation_images"]
        == sample["cases"][1]["confirmation_images"]
    )
    private_file(output / "comparison.json", json.dumps(sample, indent=2))
    return sample


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    data = run(args.out)
    print("Preview rehearsal ·", " / ".join(x["status"] for x in data["cases"]))
    print("Identical screenshot bytes at both widths ·", data["same_visible_result"])
    print("Synthetic records only. No sign-off or deployment.")
