import copy
import json

import pytest

from verification.browser import Probe, launch, run_browser
from verification.demo import walkthrough
from verification.fixtures import fixture
from verification.receipts import inspect_events, observe
from verification.report import ORDER, decision, handover, private_file, verify
from verification.transport import Stopped, checksum, origin
from verification.work import work_record


def test_local_walkthrough_has_linked_consent_repair_retest_and_independent_review(
    tmp_path,
):
    audit = walkthrough(lambda *_: None)
    tickets = verify(audit, audit["head"])
    assert tickets[6]["reason"] == "missing_receipt"
    assert tickets[-1]["firstFailure"]["release"] == "build-101"
    assert tickets[-1]["repair"] == {"release": "build-101", "reference": "draft-42"}
    assert tickets[-1]["lastAccepted"]["release"] == "build-102"
    assert tickets[-1]["costs"]["recordedRuns"] == 2
    assert audit["events"][-1]["actor"] == "reviewer"
    assert (
        len({p["trace"] for t in tickets if t.get("run") for p in t["run"]["probes"]})
        == 4
    )
    report = handover(audit)
    assert "2 of 2" in report and "15 minutes" in report and "remains unmeasured" in report
    record = work_record(tickets,pinned=True)
    assert record["observedOutcome"] == "accepted_preview"
    assert record["matchingObservations"] == 2 and record["businessImpact"] == "unmeasured"
    assert not record["authorizesRetry"] and not record["authorizesDeployment"]
    assert work_record(tickets,pinned=False)["observedOutcome"] == "hold"
    assert work_record(tickets[:7],pinned=True)["observedOutcome"] == "hold"
    assert "Synthetic walkthrough" in report
    assert "0 on target" in report and "1 on target" in report
    assert "127.0.0.1" not in report and "lazynext.invalid" not in report
    assert all(
        p["trace"] not in report
        for t in tickets
        if t.get("run")
        for p in t["run"]["probes"]
    )
    target = tmp_path / "report.html"
    private_file(target, report)
    assert target.stat().st_mode & 0o077 == 0
    with pytest.raises(FileExistsError):
        private_file(target, "replacement")
    for key in (
        "action",
        "actor",
        "request_hash",
        "previous_hash",
        "snapshot",
        "digest",
    ):
        changed = copy.deepcopy(audit)
        changed["events"][2][key] = "edited"
        with pytest.raises(Stopped):
            verify(changed)
    with pytest.raises(Stopped):
        verify(audit, "a" * 64)
    # Even an internally rehashed snapshot cannot substitute a different form.
    changed = copy.deepcopy(audit)
    last = changed["events"][-1]
    snapshot = json.loads(last["snapshot"])
    snapshot["run"]["probes"][0]["browser"]["labelIndex"] = 0
    last["snapshot"] = json.dumps(snapshot)
    last["digest"] = changed["head"] = checksum([last[k] for k in ORDER])
    with pytest.raises(Stopped):
        verify(changed)
    truncated = copy.deepcopy(audit)
    truncated["events"].pop()
    truncated["head"] = truncated["events"][-1]["digest"]
    with pytest.raises(Stopped):
        verify(truncated, audit["head"])
    for edit in ("costs","permission","trace","time","repair","review","lastAccepted","reopens","reconciliation"):
        changed = copy.deepcopy(audit)
        last = changed["events"][-1]
        snapshot = json.loads(last["snapshot"])
        if edit == "costs":
            snapshot["costs"]["humanMinutes"] = 0
        if edit == "permission":
            snapshot["run"]["permission"] = "switched"
        if edit == "trace":
            snapshot["run"]["probes"][1]["trace"] = "f" * 32
        if edit == "time":
            snapshot["run"]["observedAt"] -= 1
        if edit == "repair":
            snapshot["repair"]["reference"] = "different-fix"
        if edit == "review":
            snapshot["review"]["reference"] = "other-review"
        if edit == "lastAccepted":
            snapshot["lastAccepted"]["release"] = "other-version"
        if edit == "reopens":
            snapshot["reopenCount"] = 3
        if edit == "reconciliation":
            snapshot["run"]["resolvedBy"] = "added-later"
        last["snapshot"] = json.dumps(snapshot)
        last["digest"] = changed["head"] = checksum([last[k] for k in ORDER])
        with pytest.raises(Stopped):
            verify(changed, changed["head"])


@pytest.mark.parametrize(
    "value",
    [
        "http://example.com",
        "https://user@preview.example",
        "https://127.0.0.1",
        "https://example.com/path",
        "https://example.com?client",
        "http://localhost:9999",
    ],
)
def test_unsafe_origins(value):
    for mode in ("pilot", "fixture"):
        with pytest.raises(Stopped):
            origin(value, mode)


def test_receipt_id_deduplication_preserves_wrong_destination_and_stale_version():
    valid = {"id": "A", "destination": "test", "release": "r1"}
    base = {"complete": True, "trace": "trace", "events": [valid, valid]}
    result = inspect_events(base, "trace", "test", "r1")
    assert result["matches"] == 1 and result["other"] == 0
    records = [
        *base["events"],
        {**valid, "id": "B"},
        {**valid, "release": "r0"},
        {**valid, "destination": "x"},
    ]
    result = inspect_events({**base, "events": records}, "trace", "test", "r1")
    assert result["matches"] == 2 and result["other"] == 2
    for bad in [
        {"complete": False},
        {"trace": "wrong"},
        {"events": [dict(valid, email="unexpected")]},
        {"events": None},
    ]:
        with pytest.raises(Stopped):
            inspect_events({**base, **bad}, "trace", "test", "r1")


def test_missing_observer_can_resume_without_new_contact_then_a_duplicate_reopens():
    with fixture() as f:
        f.site.inbox_online = False
        issue = "qa-1"
        f.propose(issue)
        f.approve(issue, 1)
        run_browser(f.client("browser"), issue, f.preview)
        reviewer = f.client("reviewer")

        def poll():
            observe(f.client("receiver"), issue, f.inbox, f.site.sink_key, "qa-list")
            return reviewer.get("review", issue)

        initial = poll()
        assert initial["status"] == "unknown"
        f.site.inbox_online = True
        good = poll()
        assert good["status"] == "verified" and f.site.observed_requests == 2
        with pytest.raises(Stopped):
            decision(
                reviewer,
                issue,
                "accept",
                run=initial["run"],
                revision=initial["revision"],
                reviewer="review-1",
                reference="stale",
            )
        decision(
            reviewer,
            issue,
            "accept",
            run=good["run"],
            revision=good["revision"],
            reviewer="review-1",
            reference="reviewed",
        )
        f.site.add(next(iter(f.site.records)))
        assert poll()["status"] == "reopened"
        assert f.site.observed_requests == 2


def test_redirect_scope_change_unexpected_data_and_ambiguous_controls_never_leave_the_preview():
    from playwright.sync_api import sync_playwright

    with fixture() as f, sync_playwright() as api:
        browser = launch(api)
        try:
            for i, (case, expected) in enumerate(
                [
                    ("redirect", "outside_scope"),
                    ("external", "outside_scope"),
                    ("extra_field", "outside_scope"),
                    ("ambiguous_field", "ambiguous"),
                    ("wrong_form", "wrong_form"),
                    ("hidden_label", "missing_field"),
                    ("duplicate_form", "ambiguous"),
                    ("contradictory_label", "missing_field"),
                    ("wrong_order", "unreachable"),
                    ("removed_from_tab", "unreachable"),
                    ("transparent_field", "hidden_control"),
                    ("transparent_label", "missing_field"),
                    ("transparent_form", "hidden_control"),
                    ("transparent_button", "hidden_control"),
                    ("covered_form", "visibility_unknown"),
                    ("background_form", "outside_scope"),
                    ("drift", "version_mismatch"),
                ]
            ):
                issue = f"p{i}"
                f.site.scenario = case
                f.propose(issue)
                f.approve(issue, 1)
                if case == "drift":
                    f.site.release = "changed"
                result = run_browser(f.client("browser"), issue, f.preview, browser)
                assert result["browser"][0] == expected
                assert f.site.observed_requests == 0
        finally:
            browser.close()


def test_revocation_between_page_and_submit_stops_the_test(monkeypatch):
    with fixture() as f:
        issue = "qa-stop"
        f.propose(issue)
        f.approve(issue, 1)
        original = Probe.interact

        def revoke(self, page, timeout):
            f.client("operator").post(issue, 3, "revoke", {"reference": "stop-1"})
            return original(self, page, timeout)

        monkeypatch.setattr(Probe, "interact", revoke)
        with pytest.raises(Stopped, match="410|409"):
            run_browser(f.client("browser"), issue, f.preview)
        assert f.site.observed_requests == 0
        assert f.client("operator").get("tickets", issue)["status"] == "revoked"


def test_offline_review_cannot_submit_or_approve_a_copy():
    from playwright.sync_api import sync_playwright

    from verification.fixtures import page_html
    from verification.frontend import inspect_copy

    with sync_playwright() as api:
        browser = launch(api)
        try:
            copy = page_html("control") + "<script>document.body.remove()</script>"
            report = inspect_copy(browser, copy, "newsletter", "Email", "Subscribe")
            assert [x["keyboard"] for x in report["states"]] == [
                "controls_reachable"
            ] * 2
            assert (
                report["delivery"] == "unknown"
                and report["client_acceptance"] == "unavailable"
            )
            report = inspect_copy(
                browser, page_html("external"), "newsletter", "Email", "Subscribe"
            )
            assert all(x["resources_skipped"] == 1 for x in report["states"])
            report = inspect_copy(
                browser, page_html("wrong_order"), "newsletter", "Email", "Subscribe"
            )
            assert all(x["keyboard"] == "review_tab_order" for x in report["states"])
            for case, expected in [
                ("transparent_button", "hidden_control"),
                ("covered_form", "visibility_unknown"),
                ("below_fold", "controls_reachable"),
            ]:
                result = inspect_copy(
                    browser, page_html(case), "newsletter", "Email", "Subscribe"
                )
                assert all(x["keyboard"] == expected for x in result["states"])
        finally:
            browser.close()


def test_confirmation_needs_a_perceptible_status_after_real_navigation():
    from playwright.sync_api import sync_playwright

    with fixture() as f, sync_playwright() as api:
        browser = launch(api)
        try:
            for name, signal in [
                ("transparent_confirmation", "no_confirmation"),
                ("covered_confirmation", "visibility_unknown"),
                ("offscreen_confirmation", "visibility_unknown"),
                ("below_fold", "confirmed"),
                ("compact_label", "confirmed"),
            ]:
                f.site.scenario = name
                f.propose(name)
                f.approve(name, 1)
                previous = f.site.observed_requests
                result = run_browser(f.client("browser"), name, f.preview, browser)
                assert f.site.observed_requests - previous == 2
                assert result["browser"] == [signal, signal]
        finally:
            browser.close()

def test_observer_counts_distinct_business_records_not_distinct_trace_digests():
    with fixture() as f:
        issue = "one-record"
        f.propose(issue)
        f.approve(issue, 1)
        run_browser(f.client("browser"), issue, f.preview)
        left, right = list(f.site.records)
        f.site.records[right] = copy.deepcopy(f.site.records[left])
        result = observe(f.client("receiver"), issue, f.inbox, f.site.sink_key, "qa-list")
        review = f.client("reviewer").get("review", issue)
        assert result["recordReused"] and review["status"] == "blocked"
        assert f.site.observed_requests == 2
        doc = f.client("operator").get("export", issue)
        entries = verify(doc, doc["head"])
        assert entries[-1]["reason"] == "record_reused"
        assert work_record(entries, pinned=True)["matchingObservations"] == 0
        for row in f.site.records[left]:
            assert row["id"] not in json.dumps([result, review, doc])


def test_incomplete_rounds_cannot_be_stitched_and_later_loss_withdraws_approval():
    with fixture() as f:
        issue = "partial"
        f.propose(issue)
        f.approve(issue, 1)
        run_browser(f.client("browser"), issue, f.preview)
        left, right = list(f.site.records)
        reviewer = f.client("reviewer")

        def check(*hidden):
            f.site.unreadable = set(hidden)
            observe(f.client("receiver"), issue, f.inbox, f.site.sink_key, "qa-list")
            return reviewer.get("review", issue)

        assert check(left)["status"] == "unknown"
        assert check(right)["status"] == "unknown"
        fresh = check()
        assert fresh["status"] == "verified"
        decision(reviewer, issue, "accept", run=fresh["run"], revision=fresh["revision"],
                 reviewer="review-1", reference="pair-confirmed")
        assert check(left)["status"] == "reopened"
        assert f.site.snapshot_reads == 4
        doc = f.client("operator").get("export", issue)
        history = verify(doc, doc["head"])
        assert history[-1]["reason"] == "receipt_unknown"
        assert history[-1]["run"]["receiptPolicy"] == "pair/1"
        assert "firstFailure" not in history[-1]
        assert work_record(history, pinned=True)["observedOutcome"] == "hold"
        assert f.site.observed_requests == 2


def test_snapshot_failure_cannot_fall_back_to_per_trace_reads(monkeypatch):
    from verification.receipts import read_pair
    from verification.transport import Result

    traces = ["a" * 32, "b" * 32]
    rows = [{"trace": trace, "complete": True, "events": []} for trace in traces]
    calls = []

    def respond(host, mode, path, **kw):
        calls.append((path, json.loads(kw["data"])))
        return Result(status, {"content-type": "application/json"}, json.dumps(payload).encode())

    monkeypatch.setattr("verification.receipts.request", respond)
    invalid = [
        (404, {}), (200, rows[0]), (200, {"policy": "pair/1", "probes": rows[::-1]}),
        (200, {"policy": "pair/1", "probes": rows[:1]}),
        (200, {"policy": "pair/1", "probes": [rows[0], rows[0]]}),
        (200, {"policy": "pair/1", "probes": rows, "extra": "unexpected"}),
        (200, {"policy": "other", "probes": rows}),
    ]
    for status, payload in invalid:
        with pytest.raises(Stopped):
            read_pair("fixture", "fixture", "unused", traces)
    assert calls == [("/observations", {"traces": traces})] * len(invalid)
