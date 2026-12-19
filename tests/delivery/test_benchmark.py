"""The public table must be auditable and kept separate from real tickets."""

import json
from pathlib import Path

import pytest

from verification.benchmark import CASES, measures, public_snapshot
from verification.transport import Stopped

SNAPSHOT = (
    Path(__file__).resolve().parents[2] / "marketing" / "public" / "benchmark.json"
)


def repeated():
    original = json.loads(SNAPSHOT.read_text())
    return original, {
        **original,
        "attempts": len(CASES) * 3,
        "failed_expectations": [],
        "rows": [
            {
                **json.loads(json.dumps(row)),
                "expected": case[3],
                "elapsed_ms": 500 + rep,
                "attempt": rep,
                "operator_notes": "private details never copied",
            }
            for rep in (1, 2, 3)
            for row, case in zip(original["one_run"], CASES, strict=True)
        ],
    }


def test_snapshot_repeats_controlled_fields_only():
    original, runs = repeated()
    for row in runs["rows"]:
        row["checks"][0]["trace"] = "never copy"
        row["static"]["address"] = "never copy"
        row["axe"]["390"]["url"] = "never copy"
    new = public_snapshot(runs, original["checker_revision"])
    assert "never cop" not in json.dumps(new)
    assert new["timing"]["median_ms"] == 502
    assert new["timing"]["p90_ms"] == 503
    assert new["one_run"] == original["one_run"]
    assert new["counts_per_run"] == original["counts_per_run"]
    assert all(
        measures(new["one_run"], k) == v for k, v in new["counts_per_run"].items()
    )


@pytest.mark.parametrize(
    "change",
    [
        lambda data: data.update(external_clients=1),
        lambda data: data.update(human_reviews=1),
        lambda data: data.update(cases_digest="0" * 64),
        lambda data: data.pop("observation_policy", None),
        lambda data: data.update(failed_expectations=["silent_drop"]),
        lambda data: data["rows"].pop(),
        lambda data: data["rows"][0].update(attempt=2),
        lambda data: data["rows"][0]["static"].update(score=20),
        lambda data: next(
            r for r in data["rows"] if r["truth"] == "out_of_scope"
        ).update(submissions=1),
        lambda data: data["rows"][2]["decision"].update(journey="blocked"),
        lambda data: data["rows"][3]["decision"].update(score_drop="unknown"),
        lambda data: data["rows"][0]["static"].update(rules=["http://invalid.test/"]),
    ],
)
def test_dont_collapse_incomplete_or_variable_observations(change):
    original, runs = repeated()
    change(runs)
    with pytest.raises(Stopped):
        public_snapshot(runs, original["checker_revision"])
