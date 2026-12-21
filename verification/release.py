"""Review the complete, pinned set for one supervised release. Never publish or deploy."""

from __future__ import annotations

import argparse
import json
import os
import re
import secrets
from pathlib import Path

from . import DISPLAY_WIDTHS, RUNNER_VERSION, STABLE_MS, WIDTHS, receipt_policy
from .intake import compile_issue, digest, from_markdown, now_ms, read_json
from .report import STYLE, esc, human, private_file, stamp, verify
from .transport import Client, Stopped, token
from .work import work_record

LIMIT = 4194304


def load_plan(path: Path, head: str | None = None, *, reviewing=False):
    if path.stat().st_size > 65536:
        raise Stopped("Use a redacted issue body smaller than 64 KiB.")
    result = compile_issue(
        from_markdown(path.read_text(encoding="utf-8")), reviewing=reviewing
    )
    if result["status"] == "clarify":
        raise Stopped("Clarify the issue first.\n• " + "\n• ".join(result["questions"]))
    if head is not None and not secrets.compare_digest(result["digest"], head):
        raise Stopped("The plan differs from the independently reviewed digest.")
    return result


def stage(client: Client, plan: dict, issue: str):
    """Explicit operator step. No authorization, claim, browser, tracker or deployment."""
    check = next((c for c in plan["checks"] if c["issue"] == issue), None)
    if (
        not check
        or client.mode != plan["scope"]["mode"]
        or client.space != plan["scope"]["space"]
    ):
        raise Stopped("The issue and workspace must match the reviewed plan.")
    board = client.get("board")
    if (
        board["scope"] != plan["scope"]
        or not plan["validFrom"] <= board["now"] < plan["expiresAt"]
    ):
        raise Stopped("The current workspace or permission window does not match.")
    ack = client.post(issue, 0, "propose", check["proposal"])
    current = client.get("tickets", issue)
    if (
        current["current"]["spec"] != plan["scope"] | check["proposal"]
        or current["status"] != "proposed"
        or ack["digest"] != current["digest"]
    ):
        raise Stopped("The proposal changed. Revoke and review it with the owner.")
    return {
        "issue": issue,
        "state": "proposed",
        "authorized": False,
        "revision": ack["revision"],
    }


def assess(
    plan: dict, plan_head: str, heads: dict, documents: dict, *, now=None
) -> dict:
    """An offline decision aid. Current pins, authority and freshness need external custody."""
    now = now_ms() if now is None else now
    if not secrets.compare_digest(digest(plan), plan_head):
        raise Stopped("The release digest changed.")
    if not (
        plan.get("runner") == RUNNER_VERSION
        and plan.get("widths") == list(WIDTHS)
        and plan.get("displayOnly") == list(DISPLAY_WIDTHS)
        and plan.get("confirmationMs") == STABLE_MS
        and 1 <= len(plan["checks"]) <= 3
        and len(plan["checks"]) == plan["budget"]["runSlots"]
        and plan["maxSubmissions"] == 2 * len(plan["checks"])
    ):
        raise Stopped("Confirm the current form count, screen sizes and observation time.")
    keys = {j["issue"] for j in plan["checks"]}
    if len(keys) != len(plan["checks"]):
        raise Stopped("Each approved form needs its own reference.")
    if not isinstance(heads, dict) or set(heads) - keys or set(documents) - keys:
        raise Stopped("Keep only the planned ticket references.")
    observations = []
    stops = []
    traces = set()
    reviews = set()
    minutes = cents = slots = 0
    oldest = plan["expiresAt"]
    if not plan["validFrom"] <= now < plan["expiresAt"]:
        stops.append("The release review window is closed.")
    for check in plan["checks"]:
        issue = check["issue"]
        row = {
            "id": issue,
            "role": check["role"],
            "state": "pending",
            "reason": "missing_evidence",
            "form": check["proposal"]["form"],
            "expect": check["proposal"]["confirmation"],
        }
        observations.append(row)
        if issue not in documents or not heads.get(issue):
            continue
        document = documents[issue]
        entries = verify(document, heads[issue])
        last = entries[-1]
        if document["id"] != issue or last["spec"] != plan["scope"] | check["proposal"]:
            raise Stopped(
                "The scope or acceptance criteria changed for one of the checks."
            )
        row.update(revision=len(entries), head=heads[issue], reason=last["reason"])
        row["workRecord"] = work_record(entries, pinned=True)
        run = last.get("run", {})
        oldest = min(oldest, last["retainUntil"])
        if now >= last["retainUntil"]:
            raise Stopped(
                "Evidence has passed its retention date. Follow the erasure procedure."
            )
        if last["status"] == "revoked":
            row.update(state="hold", reason="revoked")
            stops.append("Access was revoked. Reconcile before any further work.")
            continue
        if not (
            document["events"][-1]["at_ms"] <= document["exportedAt"] <= now + 5000
        ):
            raise Stopped("The export clock needs review.")
        # A run made on an earlier version cannot stand in for a regression
        # check on this release. Include the failed runs in the same window.
        prior = {"humanMinutes": 0, "directCents": 0}
        included = set()
        for event, t in zip(document["events"], entries, strict=True):
            when = event["at_ms"]
            changed = t.get("run", {})
            if (
                event["action"] == "claim"
                and plan["validFrom"] <= when < plan["expiresAt"]
            ):
                slots += 1
                included.add(changed["id"])
                if changed["release"] != plan["release"]:
                    stops.append("A different build was tested in this review window.")
                for p in changed["probes"]:
                    if p["trace"] in traces:
                        raise Stopped("A test trace was reused.")
                    traces.add(p["trace"])
            if event["action"] == "cost" and changed["id"] in included:
                minutes += t["costs"]["humanMinutes"] - prior["humanMinutes"]
                cents += t["costs"]["directCents"] - prior["directCents"]
            prior = t["costs"]
        row.update(state="hold", attempts=len(included))
        if (
            not run
            or run.get("release") != plan["release"]
            or run["id"] not in included
        ):
            row.update(reason="current_release_missing")
            continue
        if not (
            plan["validFrom"]
            <= run["authorizedAt"]
            < run["expiresAt"]
            <= plan["expiresAt"]
        ):
            row.update(reason="permission_outside_plan")
            continue
        if (
            last.get("costRun") != run["id"]
            or last["costs"]["recordedRuns"] != last["attempts"]
        ):
            stops.append("Include the effort and costs for every attempt.")
        if last["status"] != "accepted":
            row.update(state=last["status"])
            row["reviewWidths"] = sorted({
                p["browser"]["reviewWidth"] for p in run.get("probes", [])
                if p.get("browser", {}).get("reviewWidth") in DISPLAY_WIDTHS
            })
            continue
        if plan["scope"]["mode"] == "pilot":
            safety = run.get("readiness", {})
            if safety.get("planDigest") != plan_head or any(
                not safety.get(k) or safety[k] != plan["authority"].get(k)
                for k in ("owner", "incidentOwner", "safetyRef", "erasureRef")
            ):
                row.update(reason="safety_record_differs")
                continue
        if run.get("tool", {}).get("runner") != RUNNER_VERSION:
            row.update(reason="current_display_review_required")
            continue
        if run.get("receiptPolicy") != receipt_policy(plan["scope"]["mode"]):
            row.update(reason="fresh_pair_required")
            continue
        ref = last["review"]["reference"]
        if ref.casefold() in reviews:
            raise Stopped("Use a separate review decision for each check.")
        reviews.add(ref.casefold())
        row.update(
            state="accepted",
            reason="signed_off",
            decision=ref,
            followUpAt=last["review"]["at"] + 14 * 86400000,
            observedAt=run["observedAt"],
            widths=[p["width"] for p in run["probes"]],
        )
    costs = {"runSlots": slots, "humanMinutes": minutes, "directCents": cents}
    for metric, limit in plan["budget"].items():
        if costs[metric] > limit:
            stops.append("Exceeded the agreed " + metric + " allowance.")
    count = sum(o["state"] == "accepted" for o in observations)
    if count != len(plan["checks"]):
        for case in observations:
            if case["state"] == "accepted":
                continue
            explanation = {
                "missing_receipt": "No matching test record arrived. Reconcile the destination before another submission.",
                "duplicate": "Multiple test records arrived. Check for repeated processing.",
                "misrouted": "A record reached a different destination or release. Reconcile the routing.",
                "recipient_mismatch": "The mapped test address changed. Inspect the final subscriber field before any further test.",
                "receipt_changed": "A previously observed record changed. Investigate both readings.",
                "retry_conflict": "A retry reused a record number with different details. Hold handover and inspect both attempts.",
                "record_reused": "One record appeared under both attempts. Check each record with the test list owner.",
                "fresh_pair_required": "A new check must see both screen sizes in one observation round.",
                "receipt_unknown": "The list could not be read for both attempts. Check existing records before any further submission.",
                "missing_evidence": "The current export or independent reference is missing.",
                "current_release_missing": "No matching run was registered for this build and window.",
                "permission_outside_plan": "The run falls outside the approved window.",
                "exact_match": "The designated reviewer has not signed off.",
                "safety_record_differs": "Confirm the approved release plan, owner and deletion arrangements.",
                "current_display_review_required": "Arrange a fresh approved review. Earlier display evidence is insufficient.",
                "low_contrast": "Improve text contrast on the form or reply before retesting.",
                "contrast_unknown": "A person needs to check readability against this background.",
                "confirmation_changed": "Investigate the conflicting reply with the destination owner before retrying.",
                "unsupported_form": "This form needs a different agreed test. Do not guess an answer or consent.",
                "layout_review": "Inspect the display at " + ", ".join(map(str, case.get("reviewWidths", []))) + " px.",
            }.get(case["reason"], "Review the unresolved check before proceeding.")
            stops.append(case["id"] + " · " + explanation)
    if slots != len(plan["checks"]) or len(traces) != plan["maxSubmissions"]:
        stops.append("The reserved runs differ from the registered set.")
    return {
        "protocol": "release/1",
        "result": "hold" if stops else "owner_review",
        "mode": plan["scope"]["mode"],
        "source": plan["source"],
        "owner": plan["authority"]["owner"],
        "reviewer": plan["scope"]["reviewer"],
        "destination": plan["scope"]["destination"],
        "windowSeconds": plan["scope"]["windowSeconds"],
        "release": plan["release"],
        "planDigest": plan_head,
        "asOf": now,
        "validUntil": oldest,
        "checks": observations,
        "accepted": count,
        "required": len(plan["checks"]),
        "observedEffort": costs,
        "budget": plan["budget"],
        "stops": list(dict.fromkeys(stops)),
        "authorizesDeployment": False,
    }


def render(result):
    synthetic = result["mode"] == "fixture"
    title = (
        "Keep the release on hold"
        if result["result"] == "hold"
        else "Ready for the release owner"
    )
    kind = "Synthetic exercise" if synthetic else "Private release review"
    note = (
        "All forms, approvals, decisions and costs are simulated. No client or external destination was involved."
        if synthetic
        else "Use only with separately verified current references. This is a point-in-time review of one preview."
    )
    cards = []
    for case in result["checks"]:
        follow = (f'<p>Check for a reopened issue on {stamp(case["followUpAt"])}. Keep the original deletion date.</p>'
                  if case.get("followUpAt") else "")
        cards.append(f"""<section><p class="eyebrow">{human(case["role"])} · {esc(case["id"])}</p>
<h2>{human(case["state"])} <span>· {human(case["reason"])}</span></h2>
<p>Did {esc(case["form"])} show “{esc(case["expect"])}” and produce one record per try in {esc(result["destination"])}?</p>
{follow}
<p>Attempts in scope {case.get("attempts", "Unknown")} · Reviewer decision {esc(case.get("decision", "Pending"))}</p>
<p>Revision {case.get("revision", "Unknown")} · Evidence <code>{esc(case.get("head", "Unknown"))}</code></p></section>""")
    reason = "".join("<li>" + esc(text) + "</li>" for text in result["stops"])
    next_steps = (
        f"<ul>{reason}</ul>"
        if reason
        else "<p>Inspect every record with the release owner. Check human feedback, remaining paths and any events after the observation window.</p>"
    )
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="robots" content="noindex"><title>{title} | Lazynext</title><style>{STYLE}</style></head><body>
<main><header><strong>Lazynext</strong><span>{kind}</span></header>
<p class="eyebrow">{esc(result["source"])} · {esc(result["release"])}</p>
<h1>{title}</h1><p class="lead">{note}</p>
<p>Owner {esc(result["owner"])} · Reviewer {esc(result["reviewer"])} · Test list observation window {result["windowSeconds"]} s</p>
<section class="tint"><h2>{result["accepted"]} of {result["required"]} checks accepted</h2>{next_steps}
<p>No deployment, publication, payment or message was authorized by this report.</p></section>
{"".join(cards)}
<section><h2>Limits of this review</h2><p>Each accepted check covers a keyboard interaction at 390 and 1280 pixels, a confirmation observed for 2.5 seconds and one matching test receipt per width. The same page was checked visually at 340, 768 and 1440 pixels without further submissions. Other browsers, physical devices, later errors and email delivery remain untested. It does not determine accessibility conformance or live delivery.</p>
<p>Recheck the current release and approval window before acting. A newer decision, unexpected effect or revoked permission invalidates this snapshot.</p></section>
<footer><p>Captured {stamp(result["asOf"])} · Review window ends by {stamp(result["validUntil"])}</p>
<p>Registered plan <code>{esc(result["planDigest"])}</code></p></footer></main></body></html>"""


def draft(result):
    """A closed vocabulary for a private tracker comment. No routes, costs or raw traces."""
    title = "Hold" if result["result"] == "hold" else "Release owner review requested"
    lines = [
        f"## {title} · {result['release']}",
        "",
        "Synthetic exercise only."
        if result["mode"] == "fixture"
        else "Private draft. Confirm the latest records before sharing.",
        "",
        f"{result['accepted']} of {result['required']} checks accepted.",
    ]
    for r in result["checks"]:
        lines.append(f"- {r['id']} · {r['state']} · {r['reason']}")
    return "\n".join(
        lines
        + [
            "",
            *result["stops"],
            "",
            "No deployment, full accessibility assessment or production delivery is established by these checks.",
            f"Plan digest {result['planDigest']}",
            "",
        ]
    )


def workspace_review(plan: dict, result: dict) -> dict | None:
    """A compact pin set for a private controller. Never a grant of access."""
    checks = plan["checks"]
    entries = result["checks"]
    workspace_id = r"LN-[a-f0-9]{32}"
    project = checks[0]["proposal"]["task"]
    if not (
        result["result"] == "owner_review"
        and result["mode"] == plan["scope"]["mode"] == "pilot"
        and result["release"] == plan["release"]
        and result["planDigest"] == digest(plan)
        and not result["stops"]
        and plan["validFrom"] <= result["asOf"] < result["validUntil"] <= plan["expiresAt"]
        and 1 <= len(entries) == len(checks) == result["accepted"] == result["required"] <= 3
        and re.fullmatch(workspace_id, project)
        and re.fullmatch(workspace_id, checks[0]["issue"])
        and len({c["issue"].lower() for c in checks} | {project.lower()}) == len(checks) + 1
        and all(
            row["id"] == check["issue"]
            and check["role"] == ("changed" if n == 0 else "regression")
            and check["proposal"]["task"] == project
            and row["state"] == "accepted"
            and row["attempts"] == 1
            and re.fullmatch(r"[a-f0-9]{64}", row["head"])
            for n, (check, row) in enumerate(zip(checks, entries, strict=True))
        )
    ):
        return None
    return {
        "format": "workspace-review/1",
        "project": project,
        "planDigest": result["planDigest"],
        "release": plan["release"],
        "asOf": result["asOf"],
        "validUntil": result["validUntil"],
        "required": result["required"],
        "heads": [[row["id"], row["head"]] for row in entries],
    }


def inbox_plan(plan: dict, pin: str, reads: dict) -> dict:
    """Freeze the tickets and separate read authority before the first attempt."""
    ref = reads.get("recheckRef") if isinstance(reads, dict) else None
    if not (
        isinstance(ref, str)
        and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{2,62}", ref)
        and set(reads) == {"format", "planDigest", "recheckRef", "allowRepeatedReads"}
        and reads["format"] == "handover-reads/1"
        and reads["allowRepeatedReads"] is True
        and reads["planDigest"] == pin
        and ref.casefold() not in {str(v).casefold() for v in plan["authority"].values()}
    ):
        raise Stopped("Confirm separate permission for repeated checks on this exact plan.")
    checks = plan["checks"]
    refs = [c["issue"] for c in checks]
    project = checks[0]["proposal"]["task"] if refs else ""
    if not (
        plan["scope"]["mode"] == "pilot"
        and secrets.compare_digest(digest(plan), pin)
        and 1 <= len(refs) <= 3
        and re.fullmatch(r"LN-[a-f0-9]{32}", project)
        and re.fullmatch(r"LN-[a-f0-9]{32}", refs[0])
        and len({r.lower() for r in refs} | {project.lower()}) == len(refs) + 1
        and all(
            c["role"] == ("changed" if i == 0 else "regression")
            and c["proposal"]["task"] == project
            for i, c in enumerate(checks)
        )
        and plan["maxSubmissions"] == len(refs) * 2
        and plan["budget"]["runSlots"] == len(refs)
    ):
        raise Stopped("Use the independently approved plan for this workspace job.")
    return {
        "format": "inbox-plan/2",
        "allowRepeatedReads": True,
        "recheckRef": ref,
        "project": project,
        "planDigest": pin,
        "tickets": refs,
        "space": plan["scope"]["space"],
        "destination": plan["scope"]["destination"],
        "release": plan["release"],
        "validFrom": plan["validFrom"],
        "expiresAt": plan["expiresAt"],
    }


def write_review(dest: Path, result, *, plan=None):
    dest.mkdir(mode=0o700, parents=True)
    private_file(dest / "Review.html", render(result))
    private_file(dest / "Draft.md", draft(result))
    private_file(dest / "Costs-and-evidence.json", json.dumps(result, indent=2))
    review = workspace_review(plan, result) if plan else None
    if review:
        private_file(dest / "Workspace-review.json", json.dumps(review, separators=(",", ":")))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for key in ("prepare", "pin-inbox", "stage", "check", "demo"):
        p = commands.add_parser(key)
        if key != "demo":
            p.add_argument(
                "issue", type=Path, help="Local copy of the private Markdown issue"
            )
        if key in ("pin-inbox", "stage", "check"):
            p.add_argument("--plan-head", required=True)
        if key == "pin-inbox":
            p.add_argument(
                "--read-approval", type=Path, required=True,
                help="Local custodian record of permission for repeated reads of this plan",
            )
        if key == "stage":
            p.add_argument("--check-id", required=True)
        else:
            p.add_argument("--out", type=Path, required=True)
        if key == "check":
            p.add_argument("--heads", type=Path, required=True)
            p.add_argument("--evidence", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        if args.command == "demo":
            from .release_demo import exercise

            print(json.dumps(exercise(args.out), indent=2))
            return
        package = load_plan(
            args.issue,
            getattr(args, "plan_head", None),
            reviewing=args.command == "check",
        )
        plan = package["plan"]
        if args.command == "prepare":
            private_file(args.out, json.dumps(package, indent=2, ensure_ascii=False))
            print(
                "Needs human review. Record this digest separately before the checks.\n"
                + package["digest"]
            )
        if args.command == "pin-inbox":
            pinned = inbox_plan(plan, args.plan_head, read_json(args.read_approval, limit=1024))
            private_file(args.out, json.dumps(pinned, separators=(",", ":")))
            print("Private test list plan prepared. This grants no access or approval.")
        if args.command == "stage":
            if plan["scope"]["mode"] != "pilot":
                raise Stopped("Use the local demo command for synthetic data.")
            client = Client(
                os.environ.get("DELIVERY_URL", ""),
                "pilot",
                os.environ.get("DELIVERY_SPACE", ""),
                token(os.environ.get("DELIVERY_OPERATOR_TOKEN", "")),
            )
            print(json.dumps(stage(client, plan, args.check_id)))
        if args.command == "check":
            heads = read_json(args.heads)
            docs = {}
            for j in plan["checks"]:
                path = args.evidence / (j["issue"] + ".json")
                if path.is_file():
                    docs[j["issue"]] = read_json(path, LIMIT)
            result = assess(plan, args.plan_head, heads, docs)
            write_review(args.out, result, plan=plan)
            print(result["result"])
            if result["result"] == "hold":
                parser.exit(3, "Release remains on hold.\n")
    except Stopped as e:
        parser.exit(2, f"Stopped. {e}\n")
    except (
        OSError,
        TypeError,
        ValueError,
        KeyError,
        RecursionError,
        AttributeError,
        OverflowError,
    ):
        parser.exit(
            2,
            "Stopped. Check input paths, format, separate references and fresh output locations.\n",
        )


if __name__ == "__main__":
    main()
