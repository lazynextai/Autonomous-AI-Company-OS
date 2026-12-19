"""Offline keyboard review of an approved HTML copy, without submitting it."""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

from . import DISPLAY_WIDTHS, WIDTHS
from .browser import launch, supported_controls, tab_to, visibility_issue
from .transport import Stopped, checksum, code


def inspect_copy(browser, html: str, form_id: str, label: str, button: str) -> dict:
    from playwright.sync_api import Error

    code(form_id)
    if len(html.encode()) > 524288 or not label.strip() or not button.strip():
        raise Stopped("Supply a small, approved HTML copy and the exact control names.")
    results = []
    for width in (*WIDTHS, *DISPLAY_WIDTHS):
        context = browser.new_context(
            java_script_enabled=False, service_workers="block", accept_downloads=False,
            viewport={"width": width, "height": 844}, permissions=[],
        )
        blocked = []

        def skip(route, _request=None, *, blocked=blocked):
            blocked.append(1)
            route.abort()

        try:
            context.route("**/*", skip)
            page = context.new_page()
            page.set_default_timeout(2000)
            page.set_content(html)
            form = page.locator('form[id="' + form_id + '"]')
            box = form.get_by_role("textbox", name=label, exact=True)
            send = form.get_by_role("button", name=button, exact=True)
            observed = "ambiguous_or_missing"
            if form.count() == box.count() == send.count() == 1 and box.is_visible() and send.is_visible():
                deadline = time.monotonic() + 6
                observed = "review_tab_order"
                if supported_controls(form):
                    observed = "unsupported_form"
                elif tab_to(page, box, deadline, before=send):
                    visibility = visibility_issue(box) or visibility_issue(box, label=label)
                    if visibility:
                        observed = visibility
                    elif tab_to(page, send, deadline, before=box):
                        observed = visibility_issue(send, expected=button) or "controls_reachable"
        except Error:
            observed = "unknown"
        finally:
            context.close()
        results.append({"width": width, "keyboard": observed, "resources_skipped": len(blocked)})
    return {
        "mode": "offline front-end review", "document_digest": checksum([html]), "browser": browser.version,
        "states": results[:len(WIDTHS)], "additional_samples": results[len(WIDTHS):],
        "scripts": "disabled", "submission": "never attempted",
        "delivery": "unknown", "client_acceptance": "unavailable",
        "limitations": "A saved copy can omit live styles and interactions. Review the actual environment separately.",
    }


if __name__ == "__main__":
    from playwright.sync_api import sync_playwright

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    for field in ("form", "label", "button"):
        parser.add_argument("--" + field, required=True)
    args = parser.parse_args()
    if args.file.stat().st_size > 524288:
        parser.error("Use an approved HTML copy smaller than 512 KiB.")
    with sync_playwright() as api:
        chromium = launch(api)
        try:
            print(json.dumps(inspect_copy(chromium, args.file.read_text(encoding="utf-8"),
                                          args.form, args.label, args.button), indent=2))
        finally:
            chromium.close()
