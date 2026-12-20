"""Use temporary storage only. Test the bridge from a real offline assessment."""

import json
import os
import subprocess
from pathlib import Path

from verification.intake import compile_issue, read_json
from verification.release import assess, main, workspace_review
from verification.release_demo import markdown, request


def test_complete_release_required_even_after_handover(tmp_path):
    env = {key: os.environ[key] for key in ("PATH", "HOME", "TMPDIR") if key in os.environ}
    with subprocess.Popen(
        ["node", "worker/scripts/workspace-review-fixture.mjs"],
        text=True,
        env=env,
        cwd=Path(__file__).resolve().parents[2],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
    ) as process:
        try:
            for version in ("build-101", "build-102"):
                initial = json.loads(process.stdout.readline())
                folder = tmp_path / version
                folder.mkdir()
                data = request("https://preview.example.test", version)
                data.update(
                    mode="pilot",
                    space="test-space",
                    destination="test-list",
                    windowSeconds=5,
                    safetyRef="safe-1",
                    erasureRef="cleanup-1",
                )
                for check in data["journeys"]:
                    check.update(task=initial["project"])
                data["journeys"][0]["issue"] = initial["ticket"]
                package = compile_issue(data)
                assert package["status"] == "requires_human_review", package.get("questions")
                issue = folder / "issue.md"
                issue.write_text(markdown(data))
                frozen = folder / "Inbox-plan.json"
                approved = folder / "read-scope.json"
                approved.write_text(json.dumps({
                    "format": "handover-reads/1",
                    "planDigest": package["digest"],
                    "recheckRef": "fixture-rechecks",
                    "allowRepeatedReads": True,
                }))
                main(["pin-inbox", str(issue), "--plan-head", package["digest"],
                      "--read-approval", str(approved), "--out", str(frozen)])
                assert not frozen.stat().st_mode & 0o077
                assert not any(v in frozen.read_text() for v in ("preview.example", "safe-1", "review-1", "cleanup-1"))
                package["inboxPlan"] = read_json(frozen)
                assert len(package["inboxPlan"]["tickets"]) == 3
                assert package["inboxPlan"]["format"] == "inbox-plan/2"
                assert package["inboxPlan"]["allowRepeatedReads"] is True
                print(json.dumps(package), file=process.stdin, flush=True)
                evidence = json.loads(process.stdout.readline())
                heads, docs = evidence["heads"], evidence["docs"]
                plan = package["plan"]
                short = dict(heads)
                short.pop("check-3")
                hold = assess(plan, package["digest"], short, docs)
                assert hold["result"] == "hold"
                assert workspace_review(plan, hold) is None
                headfile = folder / "references.json"
                headfile.write_text(json.dumps(heads))
                for key, doc in docs.items():
                    (folder / (key + ".json")).write_text(json.dumps(doc))
                dest = folder / "result"
                main(["check", str(issue), "--plan-head", package["digest"], "--heads", str(headfile),
                      "--evidence", str(folder), "--out", str(dest)])
                report = read_json(dest / "Costs-and-evidence.json")
                assert report["observedEffort"] == {"humanMinutes": 30, "directCents": 15, "runSlots": 3}
                pins = dest / "Workspace-review.json"
                assert not pins.stat().st_mode & 0o077
                review = read_json(pins)
                assert len(review["heads"]) == 3
                assert not any(v in pins.read_text() for v in ("preview.example", "test-list", "safe-1", "review-1", "cleanup-1"))
                print(json.dumps(review), file=process.stdin, flush=True)
            assert json.loads(process.stdout.readline()) == {"forms": 3, "withdrawn": True, "calls": 0, "rounds": 2}
            assert process.wait(timeout=15) == 0
        finally:
            process.stdin.close()
            if process.poll() is None:
                process.wait(timeout=15)
