"""The Mac assistant may only use the private rehearsal for one linked job."""

import pytest

from scripts.workspace_practice import Stopped, run

ISSUE = "LN-" + "b" * 32


def practice(
    stage="authorized",
    *,
    decisions=(True, True),
    readings=None,
    conflict=False,
    wrong_space=False,
):
    actions = []
    allowed = iter(decisions)
    common = {"id": ISSUE, "release": "build-101"}

    def invoke(command, issue, *args):
        assert issue == ISSUE
        actions.append(command)
        if command == "status":
            return {
                "id": ISSUE,
                "space": "other" if wrong_space else "lazynext-rehearsal",
                "status": stage if len(actions) == 1 else "accepted",
                "revision": (
                    {"authorized": 2, "awaiting": 6, "verified": 7}.get(stage, 1)
                    if len(actions) == 1
                    else 8
                ),
                "build": "build-101",
            }
        if command == "browser":
            assert args == (2,)
            return {**common, "revision": 6}
        if command == "observe":
            assert args == (6,)
            return {**common, "revision": 7}
        if command == "review":
            return {
                **common,
                "revision": 8 if conflict else 7,
                "status": "verified",
                "readings": readings
                if readings is not None
                else [
                    {
                        "browser": "confirmed",
                        "width": w,
                        "available": True,
                        "matches": 1,
                        "other": 0,
                    }
                    for w in [390, 1280]
                ],
            }
        if command == "clear-inbox":
            assert stage == "revoked"
            return {"empty_traces": 2}
        assert command == "simulate-accept" and args[0] == 7
        return {"practice": command, "revision": 8}

    return run(ISSUE, lambda *args: next(allowed), invoke), actions


def test_authorized_example_and_interruption():
    assert practice()[1] == [
        "status",
        "browser",
        "observe",
        "review",
        "simulate-accept",
        "status",
    ]
    assert practice("awaiting")[1] == [
        "status",
        "observe",
        "review",
        "simulate-accept",
        "status",
    ]
    assert practice("verified")[1] == ["status", "review", "simulate-accept", "status"]
    assert practice(decisions=[False])[1] == ["status"]
    assert practice(decisions=[True, False])[1] == [
        "status",
        "browser",
        "observe",
        "review",
    ]


def test_fail_closed():
    for issue in ["", "private-site", "other", ISSUE + ";", ISSUE + "/"]:
        with pytest.raises(Stopped):
            run(issue, lambda *_: True, lambda *_: pytest.fail("unexpected operation"))
    for stage in [
        "proposed",
        "running",
        "accepted",
        "unknown",
        "reopened",
        "expired",
        "blocked",
    ]:
        assert practice(stage)[1] == ["status"]
    for why in [{"conflict": True}, {"wrong_space": True}]:
        with pytest.raises(Stopped):
            practice(**why)
    assert "simulate-accept" not in practice(readings=[])[1]
    assert practice("revoked", decisions=[False])[1] == ["status"]
    assert practice("revoked")[1] == ["status", "clear-inbox"]
