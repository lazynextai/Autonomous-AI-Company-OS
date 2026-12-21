import json

import pytest

from verification.closeout import FOLLOW_UP, check, rehearsal, report, traces
from verification.report import verify
from verification.transport import Stopped


def test_erasure_records_include_all_attempts_without_disclosing_identifiers():
    doc, head, active, inbox = rehearsal()
    full = check(doc, head, active, inbox, {})
    assert full["result"] == "practice only" and full["controlMatched"]
    assert full["expected"] == full["checked"] == full["removedFromTestList"] == 2
    assert full["problems"] == [] and len(full["followUp"]) == len(FOLLOW_UP)
    assert "Practice only" in report(full)
    for t in [head, *traces(verify(doc)), *[e["marker"] for e in inbox]]:
        assert t not in report(full) and t not in json.dumps(full)
    refs = {k: "record-" + k for k in FOLLOW_UP}
    assert not check(doc, head, active, inbox, refs)["followUp"]
    for altered in [inbox[:1], inbox + inbox[:1], [inbox[1], inbox[1]],
                    [inbox[0] | {"remaining": 1}, inbox[1]],
                    [inbox[0] | {"checkedAt": 1}, inbox[1]]]:
        assert check(doc, head, active, altered, refs)["problems"]
    for altered in [{"revokedHead": "c" * 64}, {"deletedEvents": 0}, {"remaining": False}]:
        assert not check(doc, head, active | altered, inbox, refs)["controlMatched"]
    with pytest.raises(Stopped):
        check(doc, "d" * 64, active, inbox, {})
    with pytest.raises(Stopped):
        check(doc, head, active, inbox, {"unsafe": "unrelated content"})


def test_one_history_needs_both_references_and_checks_what_was_removed(tmp_path):
    from verification.demo import through_removal
    from verification.history import history, main, render

    previous, review, closing = through_removal()
    audit, head, control, inbox = closing
    inputs = {slot: "check-" + slot for slot in FOLLOW_UP}
    summary = history(*closing, inputs, review_head=review)
    assert previous["events"] == audit["events"][:-1]
    assert not summary["live_approval"] and not summary["later_evidence"] and summary["practice"]
    assert summary["costed_runs"] == summary["started_runs"] == 2
    assert summary["matched_references"] == summary["reserved_references"] == 4
    assert summary["reported_removals"] == 2 and summary["removal_records_match"]
    text = render(summary)
    for value in [review, head, "qa-list", "127.0.0.1", "draft-42", "sample-only",
                  *inputs.values(), *traces(verify(audit)), *(x["marker"] for x in inbox)]:
        assert value not in text and value not in json.dumps(summary)
    assert "390 px · Missing" in text and "1280 px · One matching record" in text
    with pytest.raises(Stopped):
        history(*closing, inputs, review_head=head)
    with pytest.raises(Stopped):
        history(*closing, inputs, review_head=previous["events"][6]["digest"])
    with pytest.raises(Stopped):
        history(audit, review, control, inbox, inputs, review_head=review)
    assert not history(audit, head, control, inbox[1:], inputs, review_head=review)["removal_records_match"]
    reversed_order = history(audit, head, control, inbox[::-1], inputs, review_head=review)
    assert render(reversed_order) == text

    def save(name, data):
        path = tmp_path / name
        path.write_text(json.dumps(data))
        return str(path)

    args = ["--audit", save("original",audit), "--control", save("control",control),
            "--follow-up", save("follow",inputs), "--review-head",review, "--closing-head",head,
            "--inbox", *(save(f"message-{i}", row) for i, row in enumerate(inbox))]
    path = tmp_path / "History.html"
    assert main(["build", *args, "--out",str(path)]) == 0
    assert path.read_text() == text and not path.stat().st_mode & 0o077
    assert main(["compare", *args, "--copy",str(path)]) == 0
    save("follow", {**inputs, "logs": "other"})
    with pytest.raises(SystemExit):
        main(["compare", *args, "--copy",str(path)])
    save("follow", inputs)
    with pytest.raises(SystemExit):
        main(["build", *args, "--out",str(path)])
    path.write_text(text + " ")
    with pytest.raises(SystemExit):
        main(["compare", *args, "--copy",str(path)])
