"""Link a supervised job to its approved release, attempts, costs and observed outcome.

Pure read-only projection of the existing event log. Nothing here grants access,
changes task status or substitutes for checking the separately held reference.
"""

from __future__ import annotations

from . import PILOT_RECEIPT_POLICY, RECEIPT_POLICY, RUNNER_VERSION, WIDTHS, receipt_policy
from .transport import code


def _require(condition):
    if not condition:
        raise ValueError("The work history is inconsistent.")


def verify_work(events, entries):
    """Check who was allowed to change each fact, even in a re-hashed copy."""
    permissions, runs, reserved, seen_costs = set(), set(), set(), set()
    previous = {}
    count = 0
    zero = {"humanMinutes": 0, "directCents": 0, "recordedRuns": 0}
    for e, t in zip(events, entries, strict=True):
        action, at = e["action"], e["at_ms"]
        prior, run = previous.get("run", {}), t.get("run", {})
        old, costs = previous.get("costs", zero), t["costs"]
        # A valid checksum alone cannot show that a later action was allowed
        # to change the repair, sign-off, or earlier disagreement.
        if action == "repair":
            _require(previous["status"] in ("reopened", "blocked"))
            _require(t["repair"] == {"reference": code(t["repair"]["reference"]), "release": run["release"]})
        else:
            _require(previous.get("repair") == t.get("repair"))
        if action != "accept":
            _require(previous.get("lastAccepted") == t.get("lastAccepted"))
        if action in ("accept", "reject", "reopen"):
            review = t["review"]
            ref = code(review["reference"])
            _require(review["at"] == at and review["accepted"] is (action == "accept"))
            _require(previous["status"] == ("accepted" if action == "reopen" else "verified"))
            _require(t["status"] == {"accept": "accepted", "reject": "blocked", "reopen": "reopened"}[action])
            _require(review["reason"] == t["reason"] == {
                "accept": "signed_off", "reject": "review_declined", "reopen": "reviewer_reopened"
            }[action])
            if action != "reopen":
                _require(at < run["expiresAt"] and ref.casefold() != run["permission"].casefold())
            if action == "accept":
                _require(t["lastAccepted"] == {"release": run["release"], "at": at, "reference": ref})
        reopened = action == "reopen" or (action == "receipts" and t["status"] == "reopened")
        _require(type(t["reopenCount"]) is int and t["reopenCount"] == previous.get("reopenCount", 0) + int(reopened))
        if action == "revoke":
            _require(t["status"] == "revoked")
        if action == "reconcile":
            _require(not prior.get("resolvedBy") and code(run["resolvedBy"]))
        elif action != "authorize":
            _require(prior.get("resolvedBy") == run.get("resolvedBy"))
        else:
            _require("resolvedBy" not in run)
        _require(t["createdAt"] == entries[0]["createdAt"] == events[0]["at_ms"])
        _require(
            t["retainUntil"] == entries[0]["retainUntil"] and at < t["retainUntil"]
        )
        _require(previous.get("status") != "revoked")
        _require(
            set(costs) == set(zero)
            and all(type(v) is int and v >= 0 for v in costs.values())
        )
        if action == "authorize":
            permit = run["permission"].casefold()
            _require(permit and permit not in permissions and run["id"] not in runs)
            _require(run["authorizedAt"] == at < run["expiresAt"] <= t["retainUntil"])
            _require(not run["probes"] and not run.get("startedAt") and "receiptPolicy" not in run)
            _require(t["status"] == "authorized" and not t.get("review"))
            _require(not prior.get("startedAt") or prior["id"] in seen_costs)
            permissions.add(permit)
            runs.add(run["id"])
        elif action == "propose":
            _require(not run and t["status"] == "proposed" and not t.get("review"))
        else:
            _require(
                run == prior
                or (
                    prior
                    and all(
                        run.get(k) == prior.get(k)
                        for k in (
                            "id",
                            "release",
                            "permission",
                            "authorizedAt",
                            "expiresAt",
                            "readiness",
                        )
                    )
                )
            )
            if action != "claim":
                _require(prior.get("startedAt") == run.get("startedAt"))
                _require(len(prior.get("probes", [])) == len(run.get("probes", [])))
                arms = 0
                for before, after in zip(
                    prior.get("probes", []), run.get("probes", []), strict=True
                ):
                    _require(
                        before["trace"] == after["trace"]
                        and before["width"] == after["width"]
                    )
                    if before.get("armedAt") != after.get("armedAt"):
                        _require(
                            action == "arm"
                            and "armedAt" not in before
                            and after["armedAt"] == at
                        )
                        arms += 1
                    if action != "browser":
                        _require(before.get("browser") == after.get("browser"))
                    if action != "receipts":
                        _require(before.get("receipt") == after.get("receipt"))
                _require(arms == int(action == "arm"))
            if action not in ("accept", "reject", "reopen"):
                _require(t.get("review") == previous.get("review"))
            for field, owner in (
                ("reportedAt", "browser"),
                ("observedAt", "receipts"),
                ("receiptPolicy", "receipts"),
                ("tool", "browser"),
            ):
                if action != owner:
                    _require(run.get(field) == prior.get(field))
        if action == "claim":
            count += 1
            _require(previous["status"] == "authorized" and run["startedAt"] == at)
            _require(at < run["expiresAt"] and t["status"] == "running")
            _require([p["width"] for p in run["probes"]] == list(WIDTHS))
            for p in run["probes"]:
                _require(set(p) == {"width", "trace"} and p["trace"] not in reserved)
                reserved.add(p["trace"])
        elif action == "browser":
            _require(previous["status"] == "running" and run["reportedAt"] == at)
        elif action == "receipts":
            _require(
                run["observedAt"] == at and run["observeAfter"] <= at < run["expiresAt"]
            )
            if "receiptPolicy" in prior or "receiptPolicy" in run:
                policy = run.get("receiptPolicy")
                # Older records remain readable. Only a current pilot can
                # support clearance, and no read can change a run's policy.
                _require(policy in (RECEIPT_POLICY, receipt_policy(t["spec"]["mode"])))
                _require(not prior.get("receiptPolicy") or prior["receiptPolicy"] == policy)
                shared = 0
                for before, after in zip(prior["probes"], run["probes"], strict=True):
                    r = after["receipt"]
                    last_reading = before.get("receipt", {})
                    earlier = (
                        {k: last_reading[k] for k in ("matches", "other", "digest")}
                        if last_reading.get("available") else last_reading.get("previous")
                    )
                    _require(type(r["available"]) is bool)
                    if "retryConflict" in r:
                        _require(r["retryConflict"] is True and not r["available"])
                    if last_reading.get("retryConflict"):
                        _require(r.get("retryConflict") is True)
                    if policy == PILOT_RECEIPT_POLICY and r["available"]:
                        _require(r.get("mapping") in ("matched", "different", "unverified"))
                        _require(r["mapping"] == "unverified" or r["matches"] + r["other"] > 0)
                    else:
                        _require("mapping" not in r)
                    if not r["available"]:
                        _require(r["matches"] == r["other"] == 0 and r["digest"] is None)
                        _require(r.get("previous") == earlier and not r.get("reused"))
                        continue
                    _require("previous" not in r)
                    if r.get("reused"):
                        _require(r["reused"] is True and r["matches"] + r["other"] > 0)
                        shared += 1
                    if earlier:
                        same = all(r[k] == earlier[k] for k in ("matches", "other"))
                        changed = (r["matches"] < earlier["matches"] or r["other"] < earlier["other"]
                                   or same != (r["digest"] == earlier["digest"]))
                        _require(changed == bool(r.get("conflict")))
                _require(shared in (0, len(WIDTHS)))
        elif action == "accept":
            _require(
                previous["status"] == "verified"
                and t["status"] == "accepted"
                and t["review"]["at"] == at
                and at < run["expiresAt"]
            )
        if action == "cost":
            _require(
                run.get("startedAt")
                and t["costRun"] == run["id"]
                and run["id"] not in seen_costs
            )
            _require(0 <= costs["humanMinutes"] - old["humanMinutes"] <= 10080)
            _require(0 <= costs["directCents"] - old["directCents"] <= 10000000)
            seen_costs.add(run["id"])
        else:
            _require(costs == old and t.get("costRun") == previous.get("costRun"))
        _require(
            costs["recordedRuns"] == len(seen_costs)
            and t["attempts"] == count <= t["spec"]["maxRuns"]
        )
        previous = t


def work_record(entries, *, pinned: bool):
    """Minimum private decision record. No traces, identities, raw payloads or URLs."""
    t = entries[-1]
    run, costs, spec = t.get("run", {}), t["costs"], t["spec"]
    review = t.get("review") or {}
    matched = sum(
        bool(
            p.get("receipt", {}).get("available")
            and p["receipt"]["matches"] == 1
            and not p["receipt"]["other"]
            and not p["receipt"].get("conflict")
            and not p["receipt"].get("reused")
            and not p["receipt"].get("retryConflict")
            and (spec["mode"] != "pilot" or p["receipt"].get("mapping") == "matched")
        )
        for p in run.get("probes", [])
    )
    current = (run.get("tool", {}).get("runner") == RUNNER_VERSION
               and run.get("receiptPolicy") == receipt_policy(spec["mode"]))
    complete = bool(
        t["attempts"]
        and t["attempts"] == costs["recordedRuns"]
        and run.get("startedAt")
        and t.get("costRun") == run.get("id")
    )
    outcome = (
        "accepted_preview"
        if pinned
        and complete
        and current
        and t["status"] == "accepted"
        and matched == len(WIDTHS)
        else "hold"
    )
    return {
        "task": spec["task"],
        "release": run.get("release"),
        "permission": run.get("permission"),
        "mode": spec["mode"],
        "recordedEffort": dict(costs),
        "allAttemptsCosted": complete,
        "auditReferenceMatched": pinned,
        "destination": spec["destination"],
        "matchingObservations": matched,
        "expectedObservations": len(WIDTHS),
        "reviewer": spec["reviewer"],
        "decisionRef": review.get("reference"),
        "observedOutcome": outcome,
        "productionDelivery": "unmeasured",
        "businessImpact": "unmeasured",
        "authorizesRetry": False,
        "authorizesDeployment": False,
    }
