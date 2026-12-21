"""Run all three components locally using the exact agency review policy."""
import secrets

import pytest

from verification import browser, receipts, report, reviewer, transport
from verification.fixtures import PROPOSAL, worker


@pytest.mark.parametrize(("challenge", "state", "mapping"), [
    ("matched", "verified", "matched"),
    ("different", "blocked", "different"),
    ("legacy", "unknown", "unverified"),
    ("retry", "blocked", None),
])
def test_same_confirmation_and_totals_require_final_address_evidence(monkeypatch, challenge, state, mapping):
    keys = {role: secrets.token_hex(32) for role in ("operator", "browser", "receiver", "reviewer")}
    sink = {"reader":secrets.token_hex(32), "writer":secrets.token_hex(32),
            "reference":"qa-list", "challenge":challenge}
    with worker(None, keys, limit=1, sink=sink) as servers:
        # No mock decision or inbox responses. Transport can reach just the
        # three temporary loopback services returned by this test process.
        route = {"https://controller.invalid":servers["url"], "https://preview.invalid":servers["preview"],
                 "https://reader.invalid":servers["inbox"]}
        original = transport.request

        def loopback(host, mode, path, **kwargs):
            assert mode == "pilot" and host in route
            return original(transport.origin(route[host], "fixture"), "fixture", path, **kwargs)

        for module in (browser, receipts, transport):
            monkeypatch.setattr(module, "request", loopback)
        people = {role:transport.Client("https://controller.invalid", "pilot", "agency-a", k)
                  for role, k in keys.items()}
        ticket = "example"
        operator = people["operator"]
        operator.post(ticket, 0, "propose", PROPOSAL)
        operator.post(ticket, 1, "authorize", {
            "release":"build-101", "permission":"test-approval", "minutes":15, "sandboxConfirmed":True,
            "readiness":{"owner":"test-owner","incidentOwner":"support-test","safetyRef":"isolation-check",
                         "erasureRef":"cleanup-check","planDigest":"a" * 64,
                         "clearance":True,"isolation":True,"cleanup":True},
        })
        screen = browser.run_browser(people["browser"], ticket, "https://preview.invalid")
        assert screen["browser"] == ["confirmed", "confirmed"]
        result = receipts.observe(people["receiver"],ticket, "https://reader.invalid", sink["reader"],"qa-list")
        if challenge == "retry":
            assert result["receipts"] == [
                dict(width=width, matches=0, other=0, available=False, retryConflict=True)
                for width in (390, 1280)
            ]
        else:
            assert [(row["matches"],row["other"],row["mapping"]) for row in result["receipts"]] == [(1,0,mapping)] * 2
        view = people["reviewer"].get("review", ticket)
        assert view["receiptPolicy"] == "pair/2" and view["status"] == state
        export = operator.get("export", ticket)
        assert report.verify(export, export["head"])[-1]["status"] == state
        html = report.handover(export, export["head"])
        if challenge == "retry":
            assert "A retry reused a record number" in html
        else:
            assert report.mapping_text({"mapping":mapping}) in html
        assert "@lazynext.invalid" not in html and "subscriber-" not in html
        if state == "verified":
            assert "accept" in dict(reviewer.options(view))
        else:
            assert "accept" not in dict(reviewer.options(view))
            with pytest.raises(transport.Stopped):
                people["reviewer"].post(ticket, view["revision"], "accept", {
                    "run":view["run"],"reviewer":"review-1","reference":"local-check","visualReview":True,
                })
