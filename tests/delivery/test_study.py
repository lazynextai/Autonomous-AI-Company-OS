"""Synthetic study fixtures only. They must never be presented as market research."""

import json
from datetime import date

import pytest

from verification.study.__main__ import main
from verification.study.analysis import analyze
from verification.study.business import model
from verification.study.evaluation import register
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
        )


def simulated(n=30, exercise=False):
    book = empty(START, exercise=exercise)
    for i in range(1, n + 1):
        ticket(book, i)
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
                    review_minutes=10 if method == "lazynext" else 20,
                    repair_minutes=0,
                    elapsed_minutes=30,
                    direct_usd="0.10",
                    incident="none",
                    version_ref="VE1",
                    evidence_ref=f"E{method}{t}P{rep}",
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


def test_primary_scoring_and_eligibility():
    book, head = simulated()
    tables = book["tables"]
    assert not analyze(book, AS_OF)["comparison"]["thresholds_met"]
    result = analyze(book, AS_OF, head)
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


def test_baseline_tie_and_all_gates_do_not_imply_innovation():
    book, head = simulated()
    discovery(book)
    for i in range(3):
        pilot(book, i)
        if i < 2:
            pilot(book, i, "2027-03", "renewal")
    result = analyze(book, AS_OF, head)
    assert all(result["gates"].values())
    assert "wider pilot" in result["decision"]
    for attempt in book["tables"]["attempts"]:
        if attempt["method"] == "fixed":
            attempt["review_minutes"] = "10"
    result = analyze(book, AS_OF, head)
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
    first = next(
        a
        for a in book["tables"]["attempts"]
        if a["method"] == "lazynext" and a["repeat"] == "1"
    )
    first["direct_usd"] = "0.11"
    result = analyze(book, AS_OF, head)["comparison"]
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
