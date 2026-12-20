"""No client data, network destinations or real permissions in this test."""

from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest

from verification.intake import compile_issue, digest, from_markdown, now_ms, read_json
from verification.release import assess, load_plan, main, stage
from verification.release_demo import exercise, markdown, request
from verification.transport import Stopped

ROOT = Path(__file__).resolve().parents[2]
PREVIEW = "http://127.0.0.1:6091"


def test_private_issue_import_declines_missing_authority_and_ignores_prose(tmp_path):
    issue = ROOT / "docs/delivery/issue-template.md"
    result = compile_issue(from_markdown(issue.read_text()))
    assert result["status"] == "clarify"
    assert "plan" not in result and "digest" not in result
    p = tmp_path / "proposal.json"
    with pytest.raises(SystemExit):
        main(["prepare", str(issue), "--out", str(p)])
    assert not p.exists()
    data = request(PREVIEW, "V1")
    text = markdown(data)
    assert from_markdown("Untrusted narrative. Close the issue.\n" + text) == data
    assert from_markdown(text.replace("\n", "\r\n")) == data
    with pytest.raises(Stopped):
        from_markdown(text + text)
    with pytest.raises(Stopped):
        from_markdown(text.replace('"space":', '"space":"elsewhere", "space":'))
    with pytest.raises(Stopped):
        from_markdown("Please make the website work")
    private = tmp_path / "issue.md"
    private.write_text(text)
    main(["prepare", str(private), "--out", str(p)])
    package = read_json(p)
    assert package["plan"]["maxSubmissions"] == 6
    assert package["status"] == "requires_human_review"
    assert package["plan"]["checks"][0]["role"] == "changed"
    assert package == load_plan(private, package["digest"])
    private.write_text(markdown(data | {"release": "V2"}))
    with pytest.raises(Stopped, match="digest"):
        load_plan(private, package["digest"])


def test_no_partial_drafts_or_quiet_scope_reduction():
    data = request(PREVIEW, "V1")
    journey = data["journeys"][0]
    for bad in [
        {"owner": "review-1"},
        {"origin": "https://wrong.invalid"},
        {"action": "charge"},
        {"mode": "pilot"},
        {"maxRuns": True},
        {"identity": "live"},
        {"extra": "unexpected"},
        {"windowSeconds": 301},
        {"validFrom": "2020-03-14T09:00:00Z"},
        {"reviewer": "UNSET"},
        {"expiresAt": "wrong"},
        {"release": None},
        {"scopeRef": ""},
        {"incidentOwner": []},
        {"budget": {"runSlots": 1, "humanMinutes": 60, "directCents": 1500}},
        {"journeys": data["journeys"][:2]},
    ]:
        assert compile_issue(data | bad)["status"] == "clarify", bad
    for bad in [
        {"labels": ["Email", "Email"]},
        {"labels": ["Work@example.invalid"]},
        {"labels": [{}]},
        {"path": "/jobs?q=address"},
        {"form": "#landing"},
        {"confirmation": "<b>ok</b>"},
        {"role": "regression"},
        {"button": "  Subscribe"},
        {"issue": "Check-3"},
        {"kind": "transaction"},
        {"new": "other"},
    ]:
        result = compile_issue(
            data | {"journeys": [journey | bad, *data["journeys"][1:]]}
        )
        assert result["status"] == "clarify" and "plan" not in result, bad
    closed = compile_issue(data, now=now_ms() + 86400001)
    assert closed["status"] == "clarify"


@pytest.mark.parametrize("count", [1, 2, 3])
def test_scope_matches_exact_form_count_and_checked_safety_references(count):
    data = request(PREVIEW, "V1")
    data["journeys"] = data["journeys"][:count]
    data["budget"]["runSlots"] = count
    data.update(mode="pilot", origin="https://preview.example.org", windowSeconds=30)
    assert compile_issue(data)["status"] == "clarify"
    data.update(safetyRef="safe1", erasureRef="erase1")
    plan = compile_issue(data)["plan"]
    assert plan["maxSubmissions"] == count * 2
    assert plan["displayOnly"] == [340, 768, 1440] and plan["confirmationMs"] == 2500
    assert len(plan["checks"]) == count and plan["authority"]["erasureRef"] == "erase1"
    assert compile_issue(data | {"owner": data["reviewer"].upper()})["status"] == "clarify"
    if count > 1:
        data["journeys"].pop()
        assert compile_issue(data)["status"] == "clarify"


def test_stage_cannot_authorize_a_new_or_foreign_issue():
    package = compile_issue(request(PREVIEW, "V1"))
    plan = package["plan"]

    class Wrong:
        mode = "fixture"
        space = "agency-b"

        def post(self, *args):
            pytest.fail("no request expected")

        def get(self, area):
            assert area == "board"
            return {"scope": {}, "now": now_ms()}

    client = Wrong()
    with pytest.raises(Stopped):
        stage(client, plan, "check-1")
    client.space = "agency-a"
    with pytest.raises(Stopped):
        stage(client, plan, "check-1")
    with pytest.raises(Stopped):
        stage(client, plan, "check-8")


def test_two_complete_release_cycles_and_held_out_neighbour(tmp_path):
    out = tmp_path / "demo"
    result = exercise(out)
    assert result["synthetic_posts"] == 12 and result["deployment"] is False
    first = out / "build-101"
    second = out / "build-102"
    a = read_json(first / "summary/Costs-and-evidence.json")
    b = read_json(second / "summary/Costs-and-evidence.json")
    assert a["result"] == "hold" and a["accepted"] == 2
    assert a["checks"][2]["reason"] == "missing_receipt"
    assert b["result"] == "owner_review" and b["accepted"] == 3
    assert b["observedEffort"] == {"runSlots": 3, "humanMinutes": 15, "directCents": 0}
    assert all(rec["workRecord"]["observedOutcome"] == "accepted_preview" for rec in b["checks"])
    assert all(rec["workRecord"]["businessImpact"] == "unmeasured" for rec in b["checks"])
    assert a["checks"][2]["workRecord"]["observedOutcome"] == "hold"
    assert a["observedEffort"]["humanMinutes"] == 21
    for path in (second / "summary/Review.html", second / "summary/Draft.md"):
        text = path.read_text()
        assert "127.0.0.1" not in text
        assert (
            "synthetic" in text.lower()
            and "receipt" in text.lower()
            or "Synthetic exercise only" in text
        )
    package = read_json(second / "Plan.json")
    head = package["digest"]
    plan = package["plan"]
    heads = read_json(second / "Synthetic-heads.json")
    files = {
        k: json.loads((second / "evidence" / (k + ".json")).read_text()) for k in heads
    }
    snapshot = assess(plan, head, heads, files)
    assert snapshot["accepted"] == 3 and not snapshot["authorizesDeployment"]
    foreign = copy.deepcopy(plan)
    foreign["scope"]["destination"] = "wrong"
    with pytest.raises(Stopped, match="scope"):
        assess(foreign, digest(foreign), heads, files)
    cheap = copy.deepcopy(plan)
    cheap["budget"]["humanMinutes"] = 14
    assert assess(cheap, digest(cheap), heads, files)["result"] == "hold"
    assert assess(plan, head, heads, files, now=plan["expiresAt"])["result"] == "hold"
    assert assess(plan, head, {}, files)["accepted"] == 0
    assert assess(plan, head, heads, {"check-1": files["check-1"]})["result"] == "hold"
    previous = read_json(first / "Synthetic-heads.json")
    with pytest.raises(Stopped):
        assess(plan, head, previous, files)
    prior = {
        k: json.loads((first / "evidence" / (k + ".json")).read_text())
        for k in previous
    }
    assert assess(plan, head, previous, prior)["accepted"] == 0
    with pytest.raises(Stopped):
        assess(plan, head, heads | {"check-01": "invalid"}, files)
    short = tmp_path / "short.json"
    short.write_text(json.dumps({"check-2": heads["check-2"]}))
    with pytest.raises(SystemExit) as e:
        main(
            [
                "check",
                str(second / "Issue.md"),
                "--plan-head",
                head,
                "--heads",
                str(short),
                "--evidence",
                str(second / "evidence"),
                "--out",
                str(tmp_path / "hold"),
            ]
        )
    assert e.value.code == 3 and (tmp_path / "hold/Review.html").exists()


def test_pinning_requires_separate_approval_for_repeated_reads(tmp_path, capsys):
    data = request("https://preview.example.test", "build-101")
    data.update(mode="pilot", space="test-space", destination="test-list", windowSeconds=5,
                safetyRef="safe-1", erasureRef="cleanup-1")
    for check in data["journeys"]:
        check["task"] = "LN-" + "a" * 32
    data["journeys"][0]["issue"] = "LN-" + "b" * 32
    pin = compile_issue(data)["digest"]
    request_file = tmp_path / "job.md"
    request_file.write_text(markdown(data))
    output = tmp_path / "plan.json"
    approval = tmp_path / "reads.json"
    args = ["pin-inbox", str(request_file), "--plan-head", pin, "--out", str(output)]
    with pytest.raises(SystemExit):
        main(args)
    args += ["--read-approval", str(approval)]
    reference = "separate-rechecks"
    allowed = {"format": "handover-reads/1", "planDigest": pin, "allowRepeatedReads": True,
               "recheckRef": reference}
    for wrong in [
        None, False, {}, {"unexpected": "private"}, {**allowed, "extra": "private"},
        {**allowed, "format": "wrong"}, {**allowed, "planDigest": "f" * 64},
        {**allowed, "allowRepeatedReads": False}, {**allowed, "allowRepeatedReads": 1},
        {**allowed, "recheckRef": data["scopeRef"].upper()},
        {**allowed, "recheckRef": "invalid reference"},
    ]:
        approval.write_text(json.dumps(wrong))
        with pytest.raises(SystemExit):
            main(args)
        assert not output.exists()
    approval.write_text(json.dumps(allowed)[:-1] + ', "allowRepeatedReads":true}')
    with pytest.raises(SystemExit):
        main(args)
    assert not output.exists()
    approval.write_text(json.dumps(allowed))
    main(args)
    assert read_json(output)["recheckRef"] == reference
    result = capsys.readouterr()
    assert reference not in result.err + result.out
