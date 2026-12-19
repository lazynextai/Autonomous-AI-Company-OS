"""Synthetic experiments never call a customer system or count as field evidence."""

import csv
import json
from dataclasses import replace

import pytest

from verification.experiment import (
    FIXTURES,
    assess,
    contrast,
    exercise,
    run,
    write_exercise,
)


@pytest.mark.parametrize("case,expected,caption", FIXTURES)
def test_observations_without_case_labels(case, expected, caption):
    plan, before, log = exercise(case)
    assert all(assess(plan, before, obs).decision != "match" for obs in log[:-1])
    assert assess(plan, before, log[-1]).decision == expected
    if case in {"browser", "handler", "queue"}:
        assert assess(plan, before, log[-1]).stage == case
    if case == "delayed_duplicate":
        assert len(log[-1].enquiries) == len(log[-2].enquiries) + 1
    if case == "return":
        assert len(before.contacts) == len(log[-1].contacts)
        assert len(before.enquiries) + 1 == len(log[-1].enquiries)
    if case == "repeat_notice":
        assert len(log[-1].notices) == 2
        assert len(before.enquiries) + 1 == len(log[-1].enquiries)


def test_unproved_or_perturbed_destination_cannot_be_routed():
    p, b, left = exercise("new")
    q, base, right = exercise("south")
    assert contrast(p, b, left[-1], q, base, right[-1]).decision == "match"
    assert contrast(p, b, left[-1], p, base, right[-1]).decision == "review"
    assert (
        contrast(p, b, left[-1], replace(q, trace="changed"), base, right[-1]).decision
        == "review"
    )
    assert (
        contrast(p, b, left[-1], q, replace(base, contacts=()), right[-1]).decision
        == "review"
    )
    assert (
        contrast(p, b, left[-1], q, base, replace(right[-1], enquiries=())).decision
        == "block"
    )
    assert (
        contrast(p, b, left[-1], q, base, replace(right[-1], complete=False)).decision
        == "review"
    )
    assert assess(p, b, replace(left[-1], through=99)).decision == "review"
    with pytest.raises(ValueError):
        exercise("external")


def test_reviewer_sheets_and_key_never_merged(tmp_path):
    results, packets = run()
    assert len(results) == len(packets) == 27
    assert (
        sum(r["decision"] == "block" and r["count_only"] == "match" for r in results)
        > 5
    )
    path = tmp_path / "test"
    assert write_exercise(path) == {"match": 5, "block": 17, "review": 5}
    assert all(f.stat().st_mode & 0o777 == 0o600 for f in path.iterdir())
    sheet = list(
        csv.DictReader((path / "Independent-review.csv").read_text().splitlines())
    )
    data = json.loads((path / "Observations.json").read_text())
    assert {row["case"] for row in sheet} == data["cases"].keys() == packets.keys()
    assert all(
        row["decision"] == "" and row["first_visible_problem"] == "" for row in sheet
    )
    assert all(
        set(v) == {"agreed_change", "starting_records", "observations"}
        for v in data["cases"].values()
    )
    assert "http" not in (path / "Observations.json").read_text()
    assert not any(r["code"] in (path / "Enquiries.html").read_text() for r in results)
    with pytest.raises(FileExistsError):
        write_exercise(path)
