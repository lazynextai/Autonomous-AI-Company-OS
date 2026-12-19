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
