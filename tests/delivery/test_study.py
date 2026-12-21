"""Synthetic study fixtures only. They must never be presented as market research."""

import json
from datetime import date

import pytest

from verification.study.__main__ import main
from verification.study.analysis import analyze
from verification.study.business import model
from verification.study.evaluation import PREVIOUS_PROTOCOL, planned_order, register, seal_answers
from verification.study.fieldbook import make_csv, report
from verification.study.schema import FIELDS, REPS, Invalid, empty, parse, read

AS_OF = date(2027, 3, 16)
START = "2026-12-17"


def row(book, name, **kwargs):
    assert set(kwargs).issubset(FIELDS[name])
    item = {key: str(kwargs.get(key, "")) for key in FIELDS[name]}
    book["tables"][name].append(item)
    return item


def ticket(book, n=1, **kwargs):
    args = {
        "sequence": n,
        "agency": f"A{(n - 1) // 10}",
        "ticket": f"T{n}",
        "site": f"S{n}",
        "template": f"X{n}",
        "stack": "Stack",
        "split": "blind",
        "kind": "historical",
        "release": "V1",
        "scope_ref": "Scope",
        "criteria_ref": "Criteria",
        "critical": "yes",
        "minutes_cap": 45,
        "spend_cap_usd": "2.00",
    }
    return row(book, "tickets", **(args | kwargs))


def pilot(book, a=1, month="2027-02", stage="pilot", **kwargs):
    args = {
        "business": "agency",
        "agency": f"A{a}",
        "month": month,
        "stage": stage,
        "scope_ref": f"Scope{a}",
        "agreement_ref": f"Agreement{a}{month}",
        "agreement_usd": 450 if stage == "pilot" else 299,
        "term_days": 30,
        "route": "authorized_company",
        "cleared_usd": 450 if stage == "pilot" else 299,
        "refund_usd": 0,
        "settlement_ref": f"R{a}{month}",
        "reconciled": "yes",
        "delivery_minutes": 20,
        "repair_minutes": 5,
        "support_minutes": 5,
        "setup_minutes": 15 if stage == "pilot" else 0,
        "loaded_hourly_usd": 40,
        "infrastructure_usd": 10,
        "other_direct_usd": 10,
        "fees_usd": 9,
        "acquisition_minutes": 60 if stage == "pilot" else 0,
        "acquisition_other_usd": 0,
        "attempted_runs": 8,
        "verified_runs": 6,
        "accepted_tickets": 3,
        "release_count": 2,
        "sites": 1,
        "failed_setups": 0,
        "unsupported_forms": 0,
        "recovery_minutes": 0,
        "accepted_work_ref": f"Work{a}{month}",
        "cleanup_ref": f"Erased{a}{month}",
        "operator": "founder",
        "first_report_minutes": 90,
    }
    return row(book, "accounts", **(args | kwargs))


def discovery(book):
    for n in range(20):
        row(
            book,
            "interviews",
            agency=f"A{n}",
            contact_state="interviewed",
            qualified="yes",
            date="2027-01-12",
            buyer_role="delivery",
            independent_agency="yes",
            site_count=40,
            similar_forms=10,
            release_frequency="weekly",
            stack="Stack",
            existing_tool="mixed",
            incident_date="2027-01-09" if n < 8 else "",
            incident="lost" if n < 8 else "none",
            incident_minutes=20 if n < 8 else "",
            basis="estimated",
            checks_per_month=20,
            minutes_per_check=35,
            hourly_value_usd=50,
            preview_available="yes",
            test_destination="yes",
            replay_approval=f"P{n}" if n < 5 else "",
            budget_review="yes" if n < 3 else "no",
            offered_usd=450,
            next_step="budget_review" if n < 3 else "none",
            next_date="2027-01-25" if n < 3 else "",
            group="care" if n < 8 else "repair" if n < 14 else "integration",
            email_only="yes",
            reviewer_ref=f"Rev{n}",
            stop_owner_ref=f"Stop{n}",
            budget_owner_ref=f"Budget{n}",
            budget_meeting_date="2027-01-25" if n < 3 else "",
            budget_meeting_ref=f"Meet{n}" if n < 3 else "",
        )


def simulated(n=30, exercise=False, *, first_critical="yes"):
    book = empty(START, exercise=exercise)
    for i in range(1, n + 1):
        ticket(book, i, critical=first_critical if i == 1 else "yes")
    frozen = register(book, parse(book), freezing=True)
    for i in range(1, n + 1):
        t = f"T{i}"
        broken = i % 2 == 1
        for role in ("primary", "second"):
            if role == "second" and t not in frozen["second_labels"]:
                continue
            row(
                book,
                "labels",
                ticket=t,
                reviewer=f"L{role}",
                role=role,
                truth="broken" if broken else "good",
                evidence_ref=f"E{role}{t}",
                independent="yes",
                blinded="yes",
            )
        for method, runs in REPS.items():
            for rep in range(1, runs + 1):
                row(
                    book,
                    "attempts",
                    ticket=t,
                    method=method,
                    repeat=rep,
                    release="V1",
                    scope_ref="Scope",
                    criteria_ref="Criteria",
                    operator=f"O{method}",
                    browser="pass",
                    destination="missing" if broken else "exact",
                    verdict="block" if broken else "pass",
                    reason="missing" if broken else "matched",
                    setup_result="ready",
                    first_issue_minutes="1.2" if broken else "",
                    operator_hourly_usd="40",
                    review_minutes=10 if method == "lazynext" else 20,
                    repair_minutes=0,
                    elapsed_minutes=30,
                    direct_usd="0.10",
                    incident="none",
                    version_ref="VE1",
                    evidence_ref=f"E{method}{t}P{rep}",
                    position=planned_order(frozen["digest"], t).index((method, rep))
                    + 1,
                    reset_ref=f"Reset{method}{t}P{rep}",
                    setup_minutes=0,
                    maintenance_minutes=0,
                    handover_minutes=0,
                    recovery_minutes=0,
                )
            row(
                book,
                "decisions",
                ticket=t,
                method=method,
                reviewer="Reviewer",
                decision="rejected" if broken else "accepted",
                decision_date="2027-02-12",
                decision_ref=f"D{method}{t}",
                followed_through="" if broken else "2027-03-01",
            )
    return book, frozen["digest"]


def test_blank_workbook_and_training_cannot_count():
    book = empty(START)
    result = analyze(book, AS_OF)
    assert not any(result["comparison"]["gates"].values())
    assert result["agency"]["recurring_gross_margin"] is None
    assert "Unknown" in report(result)
    assert result["agency"]["current_collected_monthly_usd"] == 0
    book, head = simulated(exercise=True)
    res = analyze(book, AS_OF, head)
    assert not res["comparison"]["thresholds_met"]
    assert "Training" in res["decision"]


def test_controlled_fields_and_round_trip(tmp_path):
    book = empty(START)
    ticket(book)
    make_csv(tmp_path / "rows", book)
    assert read(tmp_path / "rows") == book
    (tmp_path / "rows" / "design.csv").unlink()
    assert read(tmp_path / "rows") == book
    old = json.loads(json.dumps(book))
    del old["tables"]["design"]
    assert parse(old)["design"] == []
    legacy = tmp_path / "older.json"
    legacy.write_text(json.dumps(old))
    assert read(legacy) == book
    book["tables"]["tickets"][0]["site"] = "attendee@example.invalid"
    with pytest.raises(Invalid, match="anonymous") as exc:
        parse(book)
    assert "attendee" not in str(exc.value)
    book["tables"]["tickets"][0]["site"] = "=3*4"
    with pytest.raises(Invalid):
        parse(book)
    data = tmp_path / "data.json"
    data.write_text('{"schema":1,"schema":2}')
    with pytest.raises(Invalid, match="Duplicate"):
        read(data)


def test_registration_exclusions_separation_and_tampering():
    book = empty(START)
    ticket(book)
    t = ticket(book, 2, split="development", kind="synthetic")
    with pytest.raises(Invalid, match="share"):
        register(book, parse(book))
    t["split"] = "blind"
    with pytest.raises(Invalid, match="Synthetic"):
        register(book, parse(book))
    t.update(split="excluded", exclusion="no_permission")
    frozen = register(book, parse(book), freezing=True)
    assert frozen["planned_blind_attempts"] == 8
    t["exclusion"] = "duplicate"
    with pytest.raises(Invalid, match="changed"):
        analyze(book, AS_OF, frozen["digest"])
    t["sequence"] = "3"
    with pytest.raises(Invalid, match="position"):
        analyze(book, AS_OF)


def before_runs(book):
    return {**book, "tables": {**book["tables"], "attempts": [], "decisions": []}}


def answer_pin(book, head):
    snapshot = before_runs(book)
    return seal_answers(snapshot, parse(snapshot), head)["digest"]


def test_primary_scoring_and_eligibility():
    book, head = simulated()
    answers = answer_pin(book, head)
    tables = book["tables"]
    assert not analyze(book, AS_OF)["comparison"]["thresholds_met"]
    result = analyze(book, AS_OF, head, answers)
    c = result["comparison"]
    assert c["thresholds_met"]
    assert c["agreement"] == {"n": 6, "d": 6, "value": 1.0}
    assert c["counts"] == {"agency": 3, "site": 30, "template": 30, "stack": 1}
    lazy = c["methods"]["lazynext"]
    assert lazy["planned_attempts"] == 90
    assert lazy["false_approval"]["d"] == 15
    assert lazy["review_minutes"]["median"] == 10
    assert lazy["direct_usd_all_attempts"] == 9
    assert lazy["independent_case_upper_95_if_zero"] == pytest.approx(
        0.181036, abs=1e-6
    )
    assert c["paired_against"]["current"]["median_fraction_saved"] == 0.5
    assert not result["gates"]["discovery"]
    assert not result["manual_review"]["portfolio_evidence"]
    tables["tickets"][0]["kind"] = "pilot"
    head = register(book, parse(book))["digest"]
    assert not analyze(book, AS_OF, head)["comparison"]["gates"][
        "30_historical_cases_3_agencies"
    ]


def close_month(book):
    for item in book["tables"]["accounts"]:
        if item["stage"] == "pilot":
            item.update(
                repeat_need_ref="Changes" + item["agency"], existing_minutes="630",
                buyer_minutes="30", buyer_hourly_usd="60", avoided_or_resold_usd="0",
                benefit_ref="Value" + item["agency"],
            )
    return row(
        book, "months", month="2027-02", close_ref="CloseFeb",
        all_entries_checked="yes", cash_after_refunds_usd="1350", founder_other_usd="120",
        sales_other_usd="15", insurance_usd="40", overhead_usd="100",
        taxes_usd="120", staff_hours_available="8",
    )


def test_baseline_tie_and_all_gates_do_not_imply_innovation():
    book, head = simulated()
    answers = answer_pin(book, head)
    discovery(book)
    for i in range(3):
        pilot(book, i)
        if i < 2:
            pilot(book, i, "2027-03", "renewal")
    result = analyze(book, AS_OF, head, answers)
    assert all(result["gates"].values())
    assert not result["manual_review"]["recurring_offer_review"]
    assert "buyer value" in result["decision"]
    close_month(book)
    result = analyze(book, AS_OF, head, answers)
    assert result["manual_review"]["recurring_offer_review"]
    assert "wider pilot" in result["decision"]
    for attempt in book["tables"]["attempts"]:
        if attempt["method"] == "fixed":
            attempt["review_minutes"] = "10"
    result = analyze(book, AS_OF, head, answers)
    assert "simpler" in result["decision"]
    assert not result["manual_review"]["portfolio_evidence"]


def test_failed_repeat_unknown_and_no_best_of_selection():
    book, head = simulated(2)
    rows = book["tables"]["attempts"]
    lazy = [r for r in rows if r["method"] == "lazynext" and r["ticket"] == "T1"]
    lazy[2].update(verdict="pass", destination="exact", reason="matched")
    status = analyze(book, AS_OF, head)["comparison"]
    summary = status["methods"]["lazynext"]
    assert status["stop"] and not status["unsupported_receipt_claims"]
    assert summary["false_approval"]["n"] == 0
    assert (
        summary["critical_false_approval_attempts"] == 1
        and summary["inconsistent_results"] == 1
    )
    lazy[2]["destination"] = "missing"
    assert analyze(book, AS_OF, head)["comparison"]["unsupported_receipt_claims"] == 1
    rows.remove(lazy[1])
    with pytest.raises(Invalid, match="earlier attempt"):
        analyze(book, AS_OF, head)
    rows.remove(lazy[2])
    lazy[0]["verdict"] = "unknown"
    status = analyze(book, AS_OF, head)["comparison"]
    assert status["methods"]["lazynext"]["coverage"] == {"n": 1, "d": 2, "value": 0.5}
    assert not status["gates"]["all_planned_attempts"]


@pytest.mark.parametrize(
    "diff",
    [
        {"version_ref": "VE2"},
        {"scope_ref": "Other"},
        {"release": "Other"},
        {"criteria_ref": "Other"},
        {"direct_usd": "2.01"},
        {"elapsed_minutes": "46"},
        {"incident": "external_effect"},
    ],
)
def test_safety_and_cost_exceptions(diff):
    book, head = simulated(2)
    book["tables"]["attempts"][-1].update(diff)
    assert analyze(book, AS_OF, head)["comparison"]["stop"]


def test_blinding_disagreements_and_conflicting_roles():
    book, head = simulated(2)
    labels = book["tables"]["labels"]
    second = next(l for l in labels if l["role"] == "second")
    second["truth"] = "unknown"
    assert not analyze(book, AS_OF, head)["comparison"]["gates"][
        "independent_labels_complete"
    ]
    row(
        book,
        "labels",
        reviewer="Judge",
        ticket=second["ticket"],
        truth="good",
        role="adjudicator",
        independent="yes",
        blinded="yes",
        evidence_ref="JudgeRef",
    )
    assert analyze(book, AS_OF, head)["comparison"]["gates"][
        "independent_labels_complete"
    ]
    labels[-1]["reviewer"] = "Olazynext"
    with pytest.raises(Invalid, match="label its own"):
        analyze(book, AS_OF, head)
    with pytest.raises(Invalid, match="empty-outcome"):
        register(book, parse(book), freezing=True)


def test_reopened_outcomes_require_followup_and_independence():
    book, head = simulated(2)
    d = book["tables"]["decisions"][-1]
    d["followed_through"] = "2027-02-20"
    cmp = analyze(book, AS_OF, head)["comparison"]
    assert cmp["methods"]["lazynext"]["missing_follow_up"] == 1
    assert not cmp["gates"]["no_worse_reopening"]
    d.update(followed_through="2027-03-01", same_cause_reopen="2027-02-26")
    cmp = analyze(book, AS_OF, head)["comparison"]
    assert cmp["methods"]["lazynext"]["reopened_14d"]["n"] == 1
    assert not cmp["gates"]["no_worse_reopening"]
    d["reviewer"] = "Olazynext"
    with pytest.raises(Invalid, match="own run"):
        analyze(book, AS_OF, head)


def test_target_segment_and_recent_incidents():
    book = empty(START)
    discovery(book)
    result = analyze(book, AS_OF)["discovery"]
    assert result["gate"] and result["recent_costly_incidents"] == 8
    assert result["measured_incidents_with_artifact"] == 0
    assert result["estimated_monthly_review_value_usd"]["median"] == pytest.approx(
        583.3333
    )
    first = book["tables"]["interviews"][0]
    first["incident_date"] = "2026-10-11"
    assert not analyze(book, AS_OF)["discovery"]["gate"]
    first["site_count"] = "19"
    assert analyze(book, AS_OF)["discovery"]["qualified"] == 19
    first["preview_available"] = "no"
    with pytest.raises(Invalid, match="Replay permission"):
        analyze(book, AS_OF)


def test_cash_cohorts_refunds_and_labor():
    book = empty(START)
    p = pilot(book)
    r = pilot(book, 1, "2027-03", "renewal")
    pilot(book, 2, stage="pilot", route="test")
    pilot(book, 3, stage="pilot", route="conditional")
    pilot(book, 4, stage="letter", route="unpaid", cleared_usd=0)
    totals = analyze(book, AS_OF)["agency"]
    assert (
        totals["priced_signed_pilots"]
        == totals["paid_pilots"]
        == totals["independent_paid_renewals"]
        == 1
    )
    assert totals["recurring_direct_usd"] == 49
    assert totals["excluded_test_or_uncollected_usd"] == 900
    assert totals["annualized_current_cash_usd"] == 3588
    assert totals["current_payers"] == 1
    assert totals["cohorts"]["2027-03"]["missing_month_two"] is None
    april = analyze(book, date(2027, 4, 2))["agency"]
    assert april["current_payers"] == 0 and april["missing_current_observations"] == 1
    assert april["confirmed_churn"]["value"] is None
    r["refund_usd"] = "299"
    assert analyze(book, AS_OF)["agency"]["independent_paid_renewals"] == 0
    r["settlement_ref"] = p["settlement_ref"]
    with pytest.raises(Invalid, match="repeated"):
        analyze(book, AS_OF)


def test_prevent_ghost_collections_and_double_counting():
    book = empty(START)
    p = pilot(book)
    r = pilot(book, 1, "2027-03", "renewal")
    r["reconciled"] = "no"
    with pytest.raises(Invalid, match="reconciliation"):
        analyze(book, AS_OF)
    r.update(reconciled="yes", loaded_hourly_usd="0")
    assert analyze(book, AS_OF)["agency"]["recurring_gross_margin"] is None
    row(
        book,
        "studio",
        product="Checker",
        month=p["month"],
        status="running",
        outside_cleared_usd=450,
        settlement_ref=p["settlement_ref"],
        operator_hours=5,
        loaded_hourly_usd=40,
        support_usd=50,
        distribution_usd=100,
        infrastructure_usd=10,
        other_usd=1,
        reinvestment_comparison_usd=100,
        refunds_usd=0,
        sales_usd=0,
        failed_launch_usd=0,
    )
    with pytest.raises(Invalid, match="repeated"):
        analyze(book, AS_OF)
    book["tables"]["studio"][0]["settlement_ref"] = "DifferentSale"
    assert (
        analyze(book, AS_OF)["alternatives"]["studio_by_product"]["CHECKER"][
            "increment_vs_reinvestment_usd"
        ]
        == -11
    )


def test_channel_and_owner_boundaries():
    book = empty(START)
    for i in range(10):
        row(
            book,
            "owners",
            owner=f"A{i}",
            independent_owner="yes",
            date="2027-01-01",
            backlog="yes",
            sample_minutes=20,
            permissions_count=0,
            failed_actions=0,
            unassisted="yes" if i < 7 else "no",
            sample_completed="yes",
            real_return_date="2027-01-15" if i < 5 else "2027-01-16",
            approval_ref=f"A{i}",
            current_minutes=20,
            review_minutes=10,
            quality="equal",
        )
        if i < 3:
            pilot(book, i, business="owner")
            pilot(book, i, "2027-03", "renewal", business="owner")
        if i < 5:
            row(
                book,
                "channels",
                agency=f"P{i}",
                channel="partner",
                source_class="independent",
                consent_ref=f"C{i}",
                discussion="yes",
                authorized_replay_ref=f"PR{i}" if i < 2 else "",
                signed_pilot_ref=f"PS{i}",
                shared_policy_requested="no",
                minutes=30,
                other_spend_usd=0,
            )
    result = analyze(book, AS_OF)
    assert result["channels"]["partner_checkpoint"] == "review"
    assert result["alternatives"]["owner_counts_met"]
    assert result["agency"]["current_collected_monthly_usd"] == 0
    assert not result["manual_review"]["portfolio_evidence"]


def test_forecast_is_a_separate_scenario():
    example = model()
    assert example["max_labor_minutes_for_margin"] == 68.67
    assert example["annualized_run_rate_usd"] == pytest.approx(386218.20)
    assert round(example["modeled_sales_usd"]) == 216942
    assert round(example["after_delivery_and_acquisition_usd"], -3) == 19000
    assert example["acquisition_spend_usd"] == 144000
    assert example["yearly_sales_if_retained_usd"] == 5094960
    assert (
        model(
            fee=450, review_volume=1, old_minutes=600, new_minutes=420, buyer_rate=60
        )["additional_value_needed_usd"]
        == 270
    )
    assert model(fee=450)["max_labor_minutes_for_margin"] == 118.5
    assert (
        model(new_customers=0, starting=100, churn=0)["end_delivery_hours_per_month"]
        == 113.33
    )
    assert example["target_accounts"] == 55742
    assert example["million_arr_accounts"] == 279
    assert model(fee=49, other=3)["max_labor_minutes_for_margin"] == 11.67
    assert model(fee=1)["max_labor_minutes_for_margin"] is None
    assert model(cash_reserve=1000, monthly_burn=100)["cash_runway_months"] == 10
    with pytest.raises(Invalid):
        model(churn=-0.1)
    with pytest.raises(Invalid):
        model(months=0)


def test_cli_local_files_and_pins(tmp_path, capsys):
    folder = tmp_path / "study"
    main(["init", str(folder), "--start", START])
    data = folder / "records.json"
    assert data.stat().st_mode & 0o777 == 0o600
    with pytest.raises(SystemExit):
        main(["init", str(folder)])
    book = read(data)
    ticket(book)
    data.write_text(json.dumps(book))
    pin = tmp_path / "pin.json"
    main(["freeze", str(data), "--out", str(pin)])
    out, html = tmp_path / "score.json", tmp_path / "score.html"
    main(
        [
            "report",
            str(data),
            "--head",
            read(pin)["digest"],
            "--html",
            str(html),
            "--json",
            str(out),
        ]
    )
    assert read(out)["comparison"]["register"]["blind"] == 1
    assert "0 / 3" in html.read_text()
    assert "Collect evidence" in capsys.readouterr().out


def test_unrelated_cash_and_unaccepted_work_cannot_unlock_the_service():
    book = empty(START)
    discovery(book)
    for i in (0, 1, 8):
        pilot(book, i)
        pilot(book, i, "2027-03", "renewal")
    result = analyze(book, AS_OF)
    assert result["agency"]["priced_signed_pilots"] == 3
    assert result["agency"]["qualified_signed_pilots"] == 2
    assert not result["gates"]["three_scoped_pilots"]
    assert result["gates"]["two_collected_renewals"]
    book["tables"]["accounts"][0]["accepted_tickets"] = "0"
    result = analyze(book, AS_OF)
    assert result["agency"]["independent_paid_renewals"] == 3
    assert result["agency"]["qualified_renewals_with_accepted_work"] == 1
    assert not result["gates"]["two_collected_renewals"]
    book["tables"]["interviews"][1]["independent_agency"] = "no"
    assert analyze(book, AS_OF)["agency"]["qualified_renewals_with_accepted_work"] == 0


def test_channel_return_requires_two_permissioned_releases():
    book = empty(START)
    c = row(
        book,
        "channels",
        agency="A1",
        channel="checker",
        source_class="independent",
        consent_ref="OK1",
        discussion="yes",
        first_real_release="V1",
        return_release="V2",
        shared_policy_requested="no",
        minutes=15,
        other_spend_usd=0,
    )
    with pytest.raises(Invalid, match="permission"):
        analyze(book, AS_OF)
    c["authorized_replay_ref"] = "P1"
    result = analyze(book, AS_OF)["channels"]["checker"]
    assert result["first_real_releases"] == result["second_real_releases"] == 1
    assert result["return_share_among_first_releases"]["value"] == 1
    c["return_release"] = "V1"
    with pytest.raises(Invalid, match="different real release"):
        analyze(book, AS_OF)


def test_unsupported_repeat_and_primary_cost_limit_the_comparison():
    book, head = simulated()
    answers = answer_pin(book, head)
    first = next(
        a
        for a in book["tables"]["attempts"]
        if a["method"] == "lazynext" and a["repeat"] == "1"
    )
    first["direct_usd"] = "0.11"
    result = analyze(book, AS_OF, head, answers)["comparison"]
    assert result["thresholds_met"]
    assert result["comparisons"]["fixed"] == "no demonstrated advantage"
    assert result["methods"]["lazynext"]["direct_usd_primary"] == 3.01
    # Only a later repetition approves a case the judges cannot resolve.
    for label in book["tables"]["labels"]:
        if label["ticket"] == "T1":
            label["truth"] = "unknown"
    changed = next(
        a
        for a in book["tables"]["attempts"]
        if a["method"] == "lazynext" and a["ticket"] == "T1" and a["repeat"] == "2"
    )
    changed.update(verdict="pass", destination="exact", reason="matched")
    with pytest.raises(Invalid, match="Blind answers"):
        analyze(book, AS_OF, head, answers)
    result = analyze(book, AS_OF, head)["comparison"]
    assert result["methods"]["lazynext"]["unsupported_passes"] == 0
    assert result["methods"]["lazynext"]["unsupported_passes_all_attempts"] == 1
    assert result["stop"] and not result["gates"]["no_unjustified_pass"]


def test_verified_usage_counts_organizations_once_and_keeps_noise_separate(tmp_path):
    from verification.study.schema import PREVIOUS_CHANNELS

    book = empty(START)
    fields = {
        "channel": "agent_api",
        "consent_ref": "O1",
        "discussion": "yes",
        "authorized_replay_ref": "R1",
        "first_real_release": "Build1",
        "return_release": "Build2",
        "shared_policy_requested": "yes",
        "source_class": "independent",
        "environment_ref": "Env1",
        "completed_ticket_ref": "Closed1",
        "client_use_ref": "Signoff1",
        "unassisted_return": "yes",
        "ci_install_ref": "CI1",
        "minutes": 7,
        "other_spend_usd": 0,
    }
    row(book, "channels", agency="A1", **fields)
    row(book, "channels", agency="A1", **(fields | {"channel": "copy_review"}))
    for i, kind in enumerate(("staff", "probe", "automated", "")):
        row(book, "channels", agency=f"Unknown{i}", **(fields | {"source_class": kind}))
    result = analyze(book, AS_OF)
    group = result["channels"]["adoption"]
    assert group["organizations"]["independent_organizations"] == 1
    assert group["organizations"]["returned_unassisted"] == 1
    assert group["organizations"]["ci_return_and_policy_request"] == 1
    assert group["observations"]["independent_observations"] == 2
    assert group["observations"]["unclassified_observations"] == 1
    assert result["channels"]["agent_api"]["second_real_releases"] == 1
    assert "Signoff1" not in report(result)
    rows = book["tables"]["channels"]
    rows[0]["source_class"] = "staff"
    with pytest.raises(Invalid, match="inconsistent attribution"):
        analyze(book, AS_OF)
    rows[0]["source_class"] = "independent"
    rows[0]["environment_ref"] = ""
    with pytest.raises(Invalid, match="Client use"):
        analyze(book, AS_OF)
    book["tables"]["channels"] = [{k: rows[0][k] for k in PREVIOUS_CHANNELS}]
    source = tmp_path / "old.json"
    source.write_text(json.dumps(book))
    stats = analyze(read(source), AS_OF)["channels"]["adoption"]
    assert stats["observations"]["unclassified_observations"] == 1
    assert stats["organizations"]["independent_organizations"] == 0
    assert stats["organizations"]["return_among_client_users"]["value"] is None


def test_blind_packets_are_separate_and_repeatable(tmp_path):
    import csv

    book = empty(START)
    for n in range(1, 31):
        ticket(book, n)
    source = tmp_path / "input.json"
    source.write_text(json.dumps(book))
    folder = tmp_path / "blank"
    main(["init", str(folder), "--unstarted"])
    assert [file.name for file in folder.iterdir()] == ["Fieldbook.html"]
    assert "Recruitment has not started" in (folder / "Fieldbook.html").read_text()
    packs = tmp_path / "plans"
    custody = tmp_path / "register.json"
    main(["freeze", str(source), "--out", str(custody), "--packs", str(packs)])
    pin = read(custody)
    assert pin["protocol"]["version"] == "paired-release/4"
    for role, size in (("primary", 30), ("second", 6), ("attempts", 240)):
        path = packs / (role + ".csv")
        assert path.stat().st_mode & 0o777 == 0o600
        data = list(csv.DictReader(path.read_text().splitlines()))
        assert len(data) == size and all("agency" not in r for r in data)
        if role != "attempts":
            assert all("method" not in r and not r["truth"] for r in data)
            continue
        assert all("truth" not in r and not r["reset_ref"] for r in data)
        assert len({data[k]["method"] for k in range(0, 240, 8)}) > 1
        for t in range(30):
            chunk = data[t * 8 : (t + 1) * 8]
            assert [int(r["position"]) for r in chunk] == list(range(1, 9))
            assert [(r["method"], int(r["repeat"])) for r in chunk] == planned_order(
                pin["digest"], f"T{t + 1}"
            )
    with pytest.raises(SystemExit):
        main(
            [
                "freeze",
                str(source),
                "--out",
                str(tmp_path / "extra.json"),
                "--packs",
                str(packs),
            ]
        )
    assert not (tmp_path / "extra.json").exists()


def test_missing_time_bad_order_and_legacy_register_cannot_certify():
    from verification.study.evaluation import THIRD_PROTOCOL
    book, head = simulated()
    prior = register(book, parse(book), protocol=THIRD_PROTOCOL)
    before = analyze(book, AS_OF, prior["digest"])["comparison"]
    assert before["legacy_register_read_only"] and not before["thresholds_met"]
    legacy = register(book, parse(book), protocol=PREVIOUS_PROTOCOL)
    result = analyze(book, AS_OF, legacy["digest"])["comparison"]
    assert result["legacy_register_read_only"] and not result["thresholds_met"]
    assert "second_labels" not in result["register"]
    rows = book["tables"]["attempts"]
    rows[0]["position"] = "9"
    rows[1]["reset_ref"] = rows[0]["reset_ref"]
    rows[2]["setup_minutes"] = ""
    book["tables"]["labels"][0]["blinded"] = ""
    result = analyze(book, AS_OF, head)["comparison"]
    assert result["out_of_order_attempts"] == result["missing_or_reused_resets"] == 1
    assert result["labels_without_blinding"] == 1
    assert not result["gates"]["labor_including_setup_measured"]
    assert not result["thresholds_met"]


def test_setup_and_handover_time_can_wipe_out_apparent_advantage():
    book, head = simulated()
    answers = answer_pin(book, head)
    for r in book["tables"]["attempts"]:
        if r["method"] == "lazynext":
            r.update(
                setup_minutes="5",
                recovery_minutes="2",
                maintenance_minutes="1",
                handover_minutes="2",
            )
    result = analyze(book, AS_OF, head, answers)["comparison"]
    assert result["methods"]["lazynext"]["review_minutes"]["median"] == 10
    assert result["methods"]["lazynext"]["total_minutes"]["median"] == 20
    assert result["paired_against"]["current"]["median_fraction_saved"] == 0
    assert not result["gates"]["paired_savings_at_least_30_percent"]
    for r in book["tables"]["attempts"]:
        if r["method"] == "fixed":
            r.update(review_minutes="20.01")
        elif r["method"] == "current":
            r.update(review_minutes="30")
    result = analyze(book, AS_OF, head, answers)["comparison"]
    assert result["thresholds_met"]
    assert result["comparisons"]["fixed"] == "no demonstrated advantage"


def test_critical_wrong_pass_any_arm_unknown_not_zero_miss():
    book, head = simulated()
    row = book["tables"]["attempts"][0]
    row.update(verdict="unknown")
    c = analyze(book, AS_OF, head)["comparison"]
    assert c["methods"]["current"]["independent_case_upper_95_if_zero"] is None
    row.update(verdict="pass")
    c = analyze(book, AS_OF, head)["comparison"]
    assert (
        c["stop"] and c["critical_passes_all_methods"] == 1 and not c["thresholds_met"]
    )


@pytest.mark.parametrize("method,repeat", [(m, r) for m, n in REPS.items() for r in range(1, n + 1)])
def test_every_known_wrong_approval_stops_comparison(method, repeat):
    book, head = simulated(first_critical="no")
    answers = answer_pin(book, head)
    assert analyze(book, AS_OF, head, answers)["comparison"]["thresholds_met"]
    attempt = next(
        a for a in book["tables"]["attempts"]
        if (a["ticket"], a["method"], a["repeat"]) == ("T1", method, str(repeat))
    )
    attempt.update(verdict="pass", destination="exact", reason="matched", first_issue_minutes="")
    result = analyze(book, AS_OF, head, answers)
    c = result["comparison"]
    assert c["stop"] and not c["thresholds_met"]
    assert not c["resilience"]["eligible_for_review"]
    assert c["critical_passes_all_methods"] == 0
    assert c["wrong_passes_all_methods"] == 1
    assert c["methods"][method]["wrong_passes_including_repeats"] == 1
    assert c["methods"][method]["independent_case_upper_95_if_zero"] is None
    assert "Stop" in result["decision"]


def test_future_and_pending_meetings_and_permission_reuse():
    book = empty(START)
    discovery(book)
    records = book["tables"]["interviews"]
    r = records[0]
    r.update(budget_meeting_date="", budget_meeting_ref="")
    d = analyze(book, AS_OF)["discovery"]
    assert d["suggested_mix_reached"] and d["without_incident_all_interviews"] == 12
    assert (
        d["dated_budget_reviews"] == 2
        and d["appointments_without_confirmed_discussion"] == 1
    )
    assert not d["gate"]
    r.update(budget_meeting_date="2027-04-01")
    with pytest.raises(Invalid, match="past discussion"):
        analyze(book, AS_OF)
    r.update(budget_meeting_date="", replay_approval=records[1]["replay_approval"])
    with pytest.raises(Invalid, match="own reference"):
        analyze(book, AS_OF)
    for entry in records:
        entry.update(preview_available="no", replay_approval="")
    assert "read-only" in analyze(book, AS_OF)["decision"]


def test_paid_does_not_mean_delivered_and_labor_includes_recovery():
    book = empty(START)
    discovery(book)
    p = pilot(
        book,
        0,
        buyer_minutes=420,
        existing_minutes=600,
        buyer_hourly_usd=60,
        benefit_ref="Measured",
    )
    renewal = pilot(book, 0, "2027-03", "renewal", recovery_minutes=60)
    pilot(book, 1, refund_usd="0.01")
    pilot(book, 2, cleanup_ref="")
    pilot(book, 3, agreement_usd=300, cleared_usd=300)
    a = analyze(book, AS_OF)["agency"]
    assert a["agreed_450_pilots"] == 3 and a["collected_450_pilots"] == 2
    assert (
        a["accepted_450_pilots_with_cleanup"] == 1
        and a["qualified_renewals_with_accepted_work"] == 1
    )
    assert a["buyer_value_after_fee_usd"]["median"] == -270
    assert a["qualified_recurring_margin"] == pytest.approx(1 - 89 / 299, abs=1e-6)
    renewal.update(cleanup_ref=p["cleanup_ref"])
    with pytest.raises(Invalid, match="reused"):
        analyze(book, AS_OF)
    renewal.update(cleanup_ref="", recovery_minutes="")
    a = analyze(book, AS_OF)["agency"]
    assert (
        a["qualified_renewals_with_accepted_work"] == 0
        and a["qualified_recurring_margin"] is None
    )


def test_matching_funding_is_distinct_from_budgets():
    book, head = simulated()
    answers = answer_pin(book, head)
    discovery(book)
    for i in range(3):
        pilot(book, i)
        pilot(book, i, "2027-03", "renewal")
        row(
            book,
            "requests",
            agency=f"A{i}",
            extension="crm",
            request_ref=f"Ask{i}",
            budget_usd=50,
            budget_ref=f"Budget{i}",
            independent_departments=1,
            specific_need="Contact",
            new_permission_ref=f"NewScope{i}",
        )
    result = analyze(book, AS_OF, head, answers)
    assert result["current_budgeted_requests"] == {"crm": 3}
    assert not result["manual_review"]["eligible_adjacent_topics"]
    proposals = book["tables"]["requests"]
    for i, item in enumerate(proposals):
        item.update(
            funded_usd="25", funding_ref=f"Deposit{i}", funding_reconciled="yes"
        )
    assert not analyze(book, AS_OF, head, answers)["manual_review"]["eligible_adjacent_topics"]
    close_month(book)
    assert analyze(book, AS_OF, head, answers)["manual_review"]["eligible_adjacent_topics"] == [
        "crm"
    ]
    proposals[0]["specific_need"] = "Different"
    assert not analyze(book, AS_OF, head, answers)["manual_review"]["eligible_adjacent_topics"]
    proposals[0]["funding_ref"] = book["tables"]["accounts"][0]["settlement_ref"]
    with pytest.raises(Invalid, match="repeated"):
        analyze(book, AS_OF, head, answers)


def test_owner_payments_require_returning_owners_and_matched_costs():
    book = empty(START)
    for i in range(10):
        row(
            book,
            "owners",
            owner=f"A{i}",
            date="2027-01-02",
            backlog="yes",
            independent_owner="yes",
            sample_minutes=18,
            permissions_count=0,
            failed_actions=0,
            unassisted="yes",
            sample_completed="yes",
            real_return_date="2027-01-07" if i < 5 else "",
            approval_ref=f"App{i}",
            current_minutes=20,
            review_minutes=10,
            quality="equal",
            rollback_minutes=10,
            accepted_job_ref=f"Job{i}",
            alternative_ref=f"Alt{i}",
            baseline_cost_usd=5,
            reviewed_cost_usd=3,
        )
        if i >= 5:
            pilot(book, i, business="owner")
    a = analyze(book, AS_OF)["alternatives"]
    assert (
        a["authorized_14d_return"] == 5
        and a["returning_owners_paying_in_a_later_month"] == 0
    )
    assert not a["owner_counts_met"] and a["equal_or_better_savings"]["median"] == 0


def test_leave_one_agency_out_requires_the_registered_result_without_leaking_codes():
    book, head = simulated()
    answers = answer_pin(book, head)
    eligible = analyze(book, AS_OF, head, answers)["comparison"]["resilience"]
    assert eligible["eligible_for_review"]
    assert eligible["largest_case_share"] == pytest.approx(1 / 3)
    for arm in eligible["methods"].values():
        assert arm["strong_across_agencies"]
        assert arm["held_up"] == arm["planned"] == arm["checked"] == 3
        assert arm["least_saved_fraction"] == 0.5
    for code in ("A0", "A1", "A2", "T21", "X28", "Reset", "Ecurrent"):
        assert code not in json.dumps(eligible)
    for sample, pin in ((book, None), simulated(exercise=True), simulated(20)):
        check = analyze(sample, AS_OF, pin)["comparison"]["resilience"]
        assert not check["eligible_for_review"]
        assert not any(v["strong_across_agencies"] for v in check["methods"].values())


def test_for_one_agency_a_much_slower_setup_can_hide_behind_a_fast_median():
    book, head = simulated()
    answers = answer_pin(book, head)
    discovery(book)
    for a in book["tables"]["attempts"]:
        if a["method"] == "lazynext" and int(a["ticket"][1:]) <= 10:
            a["setup_minutes"] = "12"
    result = analyze(book, AS_OF, head, answers)
    c = result["comparison"]
    assert (
        c["thresholds_met"]
        and c["paired_against"]["current"]["median_fraction_saved"] == 0.5
    )
    arm = c["resilience"]["methods"]["current"]
    assert arm["all_historical_minutes_saved_fraction"] == 0.30
    assert arm["least_saved_fraction"] == 0.20 and arm["held_up"] == 1
    assert not c["resilience"]["eligible_for_review"]
    assert "one agency" in result["decision"]
    assert not result["manual_review"]["portfolio_evidence"]
    assert "20.0%" in report(result)


def test_omission_cannot_erase_missing_work_or_a_tie():
    book, head = simulated()
    answers = answer_pin(book, head)
    rows = book["tables"]["attempts"]
    rows[0]["handover_minutes"] = ""
    rec = analyze(book, AS_OF, head, answers)
    arm = rec["comparison"]["resilience"]["methods"]["current"]
    assert (
        arm["checked"] == 1
        and arm["planned"] == 3
        and not arm["strong_across_agencies"]
    )
    assert "Incomplete" in report(rec)
    rows[0]["handover_minutes"] = "0"
    for row in rows:
        if row["method"] == "fixed":
            row["review_minutes"] = "10"
    c = analyze(book, AS_OF, head, answers)["comparison"]["resilience"]
    assert not c["eligible_for_review"] and not c["methods"]["fixed"]["held_up"]


def test_price_pressure_does_not_use_unreconciled_or_unrelated_income():
    book = empty(START)
    discovery(book)
    for a in range(3):
        pilot(book, a)
    pilot(book, 1, "2027-03", "renewal")
    pilot(book, 2, "2027-03", "renewal")
    pressure = analyze(book, AS_OF)["agency"]["price_pressure"]
    assert pressure["paying_organizations"] == 2
    assert not pressure["complete"] and pressure["largest_share"] is None
    pilot(book, 0, "2027-03", "renewal", agreement_usd=500, cleared_usd=500)
    pilot(book, 92)
    pilot(book, 92, "2027-03", "renewal", agreement_usd=999, cleared_usd=999)
    pressure = analyze(book, AS_OF)["agency"]["price_pressure"]
    assert pressure["complete"] and pressure["paying_organizations"] == 3
    assert pressure["largest_share"] == pytest.approx(500 / 1098)
    assert pressure["monthly_usd_after_largest_leaves"] == 598
    assert pressure["monthly_contribution_usd_after_largest_leaves"] == 598 - 3 * 49
    assert pressure["margin_at_20_percent_lower_price"] == pytest.approx(
        1 - 147 / (1098 * 0.8)
    )
    book["tables"]["accounts"][4]["recovery_minutes"] = ""
    p = analyze(book, AS_OF)["agency"]["price_pressure"]
    assert not p["complete"] and p["margin_at_20_percent_lower_price"] is None


def test_dashboard_summary_excludes_names_references_and_private_fields(tmp_path):
    book, head = simulated()
    discovery(book)
    for i in range(3):
        pilot(book, i)
        pilot(book, i, "2027-03", "renewal")
    source = tmp_path / "book.json"
    source.write_text(json.dumps(book))
    out = tmp_path / "Agency-summary.json"
    main(
        [
            "report",
            str(source),
            "--as-of",
            AS_OF.isoformat(),
            "--head",
            head,
            "--answers",
            answer_pin(book, head),
            "--dashboard",
            str(out),
        ]
    )
    raw = out.read_text()
    assert len(raw.encode()) <= 2048 and not out.stat().st_mode & 0o077
    fields = json.loads(raw)
    assert fields["comparison"] == "review"
    assert fields["renewed"] == fields["collected"] == fields["held"] == 3
    assert fields["leastSaved"] == 0.50
    assert {k for k, v in fields.items() if isinstance(v, str)} == {
        "format",
        "purpose",
        "asOf",
        "comparison",
    }
    assert not any(
        key in raw
        for key in ["Scope", "Agreement", "T28", "A1", "reference", "tables", head]
    )


def test_reconciliation_capacity_refunds_and_buyer_share():
    book = empty(START)
    discovery(book)
    jobs = [pilot(book, i) for i in range(3)]
    closed = close_month(book)
    tables = book["tables"]
    row(book, "channels", agency="A0", channel="partner", source_class="independent",
        consent_ref="PartnerConsent", discussion="yes", shared_policy_requested="no",
        minutes=15, other_spend_usd=0)
    jobs[0]["referral_ref"] = "Intro"
    result = analyze(book, AS_OF)
    p = result["agency"]["closed_periods"]["latest"]
    assert p["complete"]
    assert p["delivery_cost_usd"] == 177 and p["sales_cost_usd"] == 135
    assert p["overhead_including_other_pay_usd"] == 260
    assert p["operating_result_usd"] == 778 and p["after_tax_result_usd"] == 658
    assert p["within_capacity"] and p["tracked_minutes"] == 315
    s = result["agency"]["sales_evidence"]
    assert s["both_targets_met"] == s["measured_buyers"] == 3
    assert s["paid_introductions"] == 1 and s["documented_repeat_needs"] == 3
    assert not result["manual_review"]["recurring_offer_review"]
    closed["staff_hours_available"] = "5"
    jobs[0].update(referral_ref="PartnerConsent", existing_minutes="592.49")
    jobs[1]["avoided_or_resold_usd"] = ""
    tables["accounts"][2]["repeat_need_ref"] = "ValueA2"
    a = analyze(book, AS_OF)["agency"]
    assert a["closed_periods"]["latest"]["additional_minutes_needed"] == 15
    assert not a["closed_periods"]["latest"]["within_capacity"]
    s = a["sales_evidence"]
    # The third buyer quoted the same proof twice. Neither use qualifies yet.
    assert s["measured_buyers"] == 1 and s["both_targets_met"] == 0
    assert s["unknown_buyers"] == 2 and not s["paid_introductions"]
    assert s["documented_repeat_needs"] == 2
    tables["accounts"][2]["repeat_need_ref"] = ""
    s = analyze(book, AS_OF)["agency"]["sales_evidence"]
    assert s["measured_buyers"] == 2 and s["both_targets_met"] == 1
    assert s["unknown_buyers"] == 1 and s["documented_repeat_needs"] == 2
    jobs[0]["refund_usd"] = "10"
    assert not analyze(book, AS_OF)["agency"]["closed_periods"]["latest"]["complete"]
    closed["cash_after_refunds_usd"] = "1340"
    a = analyze(book, AS_OF)["agency"]
    assert a["closed_periods"]["latest"]["after_tax_result_usd"] == 648
    assert a["accepted_450_pilots_with_cleanup"] == 2
    closed["all_entries_checked"] = "no"
    assert not analyze(book, AS_OF)["agency"]["closed_periods"]["latest"]["complete"]
    closed["month"] = "2027-03"
    with pytest.raises(Invalid, match="month after"):
        analyze(book, AS_OF)


def test_include_failed_unpaid_work_and_no_earnings_in_closed_period():
    book = empty(START)
    job = pilot(book, route="unpaid", cleared_usd=0, settlement_ref="", attempted_runs=0,
                verified_runs=0, accepted_tickets=0, failed_setups=1)
    closed = close_month(book)
    closed["cash_after_refunds_usd"] = "0"
    p = analyze(book, AS_OF)["agency"]["closed_periods"]["latest"]
    assert p["complete"] and p["after_tax_result_usd"] == -494
    assert p["operating_margin"] is p["gross_margin"] is p["after_tax_margin"] is None
    job["route"] = "test"
    assert not analyze(book, AS_OF)["agency"]["closed_periods"]["latest"]["complete"]
    job["route"] = "unpaid"
    job["recovery_minutes"] = ""
    assert not analyze(book, AS_OF)["agency"]["closed_periods"]["latest"]["complete"]
    assert not analyze(book, date(2027, 4, 1))["agency"]["closed_periods"]["latest"]["complete"]


def test_blind_costs_and_first_issue_measurements():
    book, head = simulated()
    answers = answer_pin(book, head)
    runs = book["tables"]["attempts"]

    def evaluate():
        return analyze(book, AS_OF, head, answers)["comparison"]

    result = evaluate()["methods"]["lazynext"]
    assert result["first_issue_minutes"] == {"n": 45, "median": 1.2, "p90": 1.2}
    assert result["primary_with_labor_usd"] == 203
    assert result["all_with_labor_usd"] == 609
    for attempt in runs:
        if attempt["method"] == "lazynext":
            attempt["operator_hourly_usd"] = "90"
    assert evaluate()["comparisons"]["fixed"] == "no demonstrated advantage"
    runs[0].update(setup_result="failed", verdict="unknown", first_issue_minutes="")
    assert evaluate()["methods"]["current"]["setup_failures"] == 1
    runs[0]["verdict"] = "block"
    assert evaluate()["stop"]
    runs[0].update(setup_result="ready", first_issue_minutes="41")
    assert evaluate()["stop"]
    runs[0].update(first_issue_minutes="", operator_hourly_usd="")
    result = evaluate()
    assert not result["thresholds_met"]
    assert result["methods"]["current"]["primary_with_labor_usd"] is None


def test_prior_attempt_records_need_new_measurements(tmp_path):
    from verification.study.schema import V3_FIELDS
    book, head = simulated()
    del book["tables"]["months"]
    for a in book["tables"]["attempts"]:
        for k in set(a) - set(V3_FIELDS["attempts"]):
            del a[k]
    source = tmp_path / "old.json"
    source.write_text(json.dumps(book))
    restored = read(source)
    assert restored["tables"]["months"] == []
    c = analyze(restored, AS_OF, head)["comparison"]
    assert not c["thresholds_met"]
    assert c["methods"]["lazynext"]["unpriced_attempts"] == 90


def test_answer_custody_and_cross_arm_review(tmp_path):
    book, head = simulated()
    only_plan = analyze(book, AS_OF, head)["comparison"]
    assert not only_plan["thresholds_met"] and not only_plan["answers_matched"]
    snapshot = before_runs(book)
    source, pin = tmp_path / "answers.json", tmp_path / "seal.json"
    source.write_text(json.dumps(snapshot))
    main(["seal", str(source), "--head", head, "--out", str(pin)])
    seal = json.loads(pin.read_text())
    assert set(seal) == {"format", "digest", "labels", "cases"}
    assert seal["labels"] == 36 and seal["cases"] == 30
    answers = seal["digest"]
    assert not pin.stat().st_mode & 0o077
    with pytest.raises(Invalid, match="before any"):
        seal_answers(book, parse(book), head)
    with pytest.raises(Invalid, match="original register"):
        seal_answers(snapshot, parse(snapshot), "a" * 64)
    labels = book["tables"]["labels"]
    labels.reverse()
    assert analyze(book, AS_OF, head, answers)["comparison"]["thresholds_met"]
    label = labels[0]
    for field, bad in [
        ("reviewer", "Another"), ("evidence_ref", "Swap"), ("blinded", "no"), ("truth", "unknown")
    ]:
        original, label[field] = label[field], bad
        with pytest.raises(Invalid, match="Blind answers"):
            analyze(book, AS_OF, head, answers)
        label[field] = original
    decision = book["tables"]["decisions"][0]
    for role in ("Oagent", "Lprimary"):
        decision["reviewer"] = role
        with pytest.raises(Invalid, match="operator|separate reviewer"):
            analyze(book, AS_OF, head, answers)
    decision.update(reviewer="Outside", decision_ref=label["evidence_ref"])
    with pytest.raises(Invalid, match="own evidence"):
        analyze(book, AS_OF, head, answers)
    label["blinded"] = "no"
    with pytest.raises(Invalid, match="all blind answers"):
        seal_answers(snapshot, parse(snapshot), head)
    label["blinded"] = "yes"
    labels.remove(next(x for x in labels if x["role"] == "second"))
    with pytest.raises(Invalid, match="all blind answers"):
        seal_answers(snapshot, parse(snapshot), head)


def test_private_review_sheets_are_separate_and_bound_to_the_run(tmp_path, capsys):
    import csv
    from verification.study.masking import REVIEW, csv_text, match

    book, head = simulated(3)
    answers = answer_pin(book, head)
    book["tables"]["decisions"] = []
    source, folder = tmp_path / "results.json", tmp_path / "blind"
    source.write_text(json.dumps(book))
    common = [str(source), "--head", head, "--answers", answers, "--cards", str(folder),
              "--as-of", AS_OF.isoformat()]
    main(["mask", *common])
    pin = capsys.readouterr().out.strip().splitlines()[-1]
    assert len(pin) == 64
    views = (folder / "Observations.csv").read_text()
    assert not any(k in views.lower() for k in ("ticket", "agency", "truth", "method", "lazynext",
                                                "current", "fixed", "version", "operator", "verdict"))
    assert all(p.stat().st_mode & 0o077 == 0 for p in folder.iterdir())
    cards = list(csv.DictReader(views.splitlines()))
    responses = list(csv.DictReader((folder / "Decisions.csv").read_text().splitlines()))
    assert [r["card"] for r in responses] == [c["card"] for c in cards]
    assert len({r["card"] for r in cards}) == 24
    for i, r in enumerate(responses):
        r.update(judgement="advance" if cards[i]["destination"] == "exact" else "hold",
                 reference=f"Judged{i}")
    responses.reverse()
    returned, out = tmp_path / "returned.csv", tmp_path / "observed.json"
    responses[0]["judgement"] = "unresolved"
    returned.write_text(csv_text(REVIEW, responses))
    main(["match", *common, "--key-digest", pin, "--responses", str(returned),
          "--reviewer", "Outside", "--out", str(out)])
    result = read(out)
    assert result["judgements"] == 24 and result["disagreements"] == result["unresolved"] == 1
    assert result["can_approve"] is False and read(source) == book

    def check(person="Outside"):
        return match(folder, pin, returned, book, parse(book), AS_OF, head, answers, person)

    for person in ("Ocurrent", "Lprimary", "Lsecond"):
        with pytest.raises(Invalid, match="outside"):
            check(person)
    for invalid in (responses[:22], responses + responses[:1],
                    responses[:-1] + [{**responses[-1], "card": "MadeUp"}],
                    [{**responses[0], "reference": "EprimaryT2"}, *responses[1:]]):
        returned.write_text(csv_text(REVIEW, invalid))
        with pytest.raises(Invalid):
            check()
    returned.write_text(csv_text(REVIEW, responses))
    book["tables"]["attempts"][0]["review_minutes"] = "29"
    with pytest.raises(Invalid, match="observations"):
        check()
    book["tables"]["attempts"][0]["review_minutes"] = "20"
    assert check()["unresolved"] == 1
    (folder / "Coordinator.json").write_text("{}")
    with pytest.raises(Invalid, match="matching file"):
        check()


def test_repeated_disagreement_and_unfinished_peer_reviews_do_not_clear():
    book, head = simulated()
    answers = answer_pin(book, head)
    def result():
        return analyze(book, AS_OF, head, answers)["comparison"]
    peer = next(r for r in book["tables"]["decisions"]
                if r["ticket"] == "T2" and r["method"] == "fixed")
    peer["followed_through"] = ""
    assert not result()["gates"]["all_decisions_and_follow_up"]
    peer["followed_through"] = "2027-03-01"
    attempt = next(r for r in book["tables"]["attempts"]
                   if r["ticket"] == "T2" and r["method"] == "agent" and r["repeat"] == "3")
    attempt["verdict"] = "unknown"
    assert result()["stop"] and not result()["gates"]["same_verdict_on_every_repeat"]
    attempt["verdict"] = "pass"
    assert result()["thresholds_met"]


def test_display_rounding_cannot_award_a_win():
    book, head = simulated()
    for r in book["tables"]["attempts"]:
        r["review_minutes"] = "0"
        r["maintenance_minutes"] = "70000.01" if r["method"] == "lazynext" else "100000"
    c = analyze(book, AS_OF, head, answer_pin(book, head))["comparison"]
    assert c["paired_against"]["current"]["median_fraction_saved"] == 0.3
    assert not c["gates"]["paired_savings_at_least_30_percent"]


def test_receipt_without_finished_work_cannot_establish_profit():
    book = empty(START)
    discovery(book)
    a, b, c = [pilot(book, i) for i in range(3)]
    close_month(book)
    a.update(accepted_tickets="0", accepted_work_ref="", cleanup_ref="")
    b["benefit_ref"] = b["settlement_ref"]
    r = analyze(book, AS_OF)
    assert r["agency"]["collected_450_pilots"] == 3
    assert r["agency"]["sales_evidence"]["measured_buyers"] == 1
    assert not r["agency"]["closed_periods"]["latest"]["complete"]
    assert not r["economics"]["gross_target_met"]
    assert not r["manual_review"]["recurring_offer_review"]


def test_masked_review_checks_the_handout_and_returned_observations(tmp_path):
    import csv
    import json
    import re
    from verification.study.masking import REVIEW, csv_text, mask, match

    book, head = simulated(2, exercise=True)
    answers = answer_pin(book, head)
    book["tables"]["decisions"] = []
    study = book, parse(book), AS_OF, head, answers
    folder = tmp_path / "packet"
    key = mask(folder, *study)
    original = folder / "Observations.csv"
    page = folder / "Review.html"
    template = folder / "Decisions.csv"
    returned = tmp_path / "returned.csv"
    html = page.read_text()
    data = json.loads(re.search(r'id="packet" type="application/json">(.*?)</script>', html)[1])
    cards = list(csv.DictReader(original.read_text().splitlines()))
    assert data == {"cards": cards, "columns": list(REVIEW)}
    assert all(set(row) == {"card", "browser", "destination"} for row in cards)
    assert all(x not in html.lower() for x in ("lazynext", "oprimary", "eprimary", "t1,", head, answers, key))
    assert "Practice only" in html and "connect-src 'none'" in html and "sha256-" in html
    replies = list(csv.DictReader(template.read_text().splitlines()))
    for n, r in enumerate(replies):
        r.update(reference=f"Choice{n}", judgement="unresolved")

    def check(rows):
        returned.write_text(csv_text(REVIEW, rows))
        return match(folder, key, returned, *study, "Outside")

    result = check(replies[::-1])
    assert result["returned_observations_checked"] and not result["can_approve"]
    assert result["unresolved"] == 16
    for k in ("browser", "destination"):
        with pytest.raises(Invalid, match="returned observation"):
            check([{**replies[0], k: "unknown"}, *replies[1:]])
    for file, message in [(original, "observation sheet"), (page, "private review page")]:
        saved = file.read_bytes()
        file.write_bytes(saved.replace(b"exact", b"missing", 1))
        assert file.read_bytes() != saved
        with pytest.raises(Invalid, match=message):
            check(replies)
        file.unlink()
        with pytest.raises(Invalid, match=message):
            check(replies)
        file.write_bytes(saved)
    assert check(replies) == result


def test_earlier_review_sheets_remain_readable_without_claiming_a_new_check(tmp_path):
    import json
    from verification.study.masking import (
        LEGACY_FORMAT, LEGACY_REVIEW, PUBLIC, csv_text, mask, match,
    )
    from verification.study.schema import canonical

    book, head = simulated(1)
    answers = answer_pin(book, head)
    book["tables"]["decisions"] = []
    study = book, parse(book), AS_OF, head, answers
    directory = tmp_path / "current"
    key = mask(directory, *study)
    cards = json.loads((directory / "Coordinator.json").read_text())["cards"]
    responses = tmp_path / "review.csv"
    responses.write_text(csv_text(LEGACY_REVIEW, [
        dict(card=row["card"], judgement="hold", reference=f"Judged{i}") for i, row in enumerate(cards)
    ]))
    with pytest.raises(Invalid, match="headings"):
        match(directory, key, responses, *study, "Outside")
    earlier = tmp_path / "earlier"
    earlier.mkdir()
    rows = sorted(book["tables"]["attempts"], key=lambda r: (r["ticket"].upper(), r["method"], r["repeat"]))
    source = canonical([LEGACY_FORMAT, head, answers, rows])
    packet = {"format": LEGACY_FORMAT, "source": source, "cards": cards}
    (earlier / "Coordinator.json").write_text(json.dumps(packet))
    (earlier / "Observations.csv").write_bytes(csv_text(PUBLIC, cards).encode())
    result = match(earlier, canonical(packet), responses, *study, "Outside")
    assert result["judgements"] == 8
    assert not result["can_approve"] and not result["returned_observations_checked"]
