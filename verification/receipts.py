"""Independent, read-only observer for a client-owned synthetic test inbox."""
from __future__ import annotations

import json
import re
import time

from . import PILOT_RECEIPT_POLICY, WIDTHS, receipt_policy
from .transport import Client, Stopped, checksum, code, origin, request, token


def inspect_events(payload: dict, trace: str, destination: str, release: str, *, mode="fixture") -> dict:
    """Count business records, not retries of a receipt notification."""
    policy = receipt_policy(mode)
    mapped = policy == PILOT_RECEIPT_POLICY
    if (not isinstance(payload, dict) or set(payload) != {"trace", "complete", "events"} or payload["trace"] != trace
            or payload["complete"] is not True or not isinstance(payload["events"], list)
            or len(payload["events"]) > 256):
        raise Stopped("Incomplete observation.")
    fields = {"id", "destination", "release"}
    if mapped:
        fields.update(("created", "expires", "mapping"))
    events = set()
    for event in payload["events"]:
        if not isinstance(event, dict) or set(event) != fields:
            raise Stopped("Unexpected event fields.")
        record = (code(event["id"]), code(event["destination"]), code(event["release"]))
        if mapped:
            created, expires, mapping = event["created"], event["expires"], event["mapping"]
            if (type(created) is not int or type(expires) is not int
                    or not 0 < created < expires <= 2**53 - 1
                    or mapping not in ("matched", "different", "unverified")):
                raise Stopped("Incomplete test address evidence.")
            record += (created, expires, mapping)
        events.add(record)
    matches = sum(row[1:3] == (destination, release) for row in events)
    evidence = [trace, sorted(events)]
    result = {"available": True, "matches": matches, "other": len(events) - matches}
    if mapped:
        # Every status comes from the terminal test list. Nothing here tries
        # to recover an address or manufacture a match from a browser trace.
        states = {row[-1] for row in events}
        result["mapping"] = ("different" if "different" in states else
                             "matched" if states == {"matched"} else "unverified")
        evidence.insert(0, policy)
    return {**result, "digest": checksum(evidence)}


def read_pair(inbox: str, mode: str, inbox_key: str, traces: list[str]) -> list[dict]:
    """One read-only request. Two independent reads cannot establish a common state."""
    policy = receipt_policy(mode)
    query = {"traces": traces}
    if mode == "pilot":
        query["policy"] = policy
    response = request(inbox, mode, "/observations", key=inbox_key,
                       data=json.dumps(query).encode(), limit=196608)
    if response.status != 200:
        raise Stopped("Receipt evidence unavailable.")
    packet = response.json()
    rows = packet.get("probes")
    if (set(packet) != {"policy", "probes"} or packet.get("policy") != policy
            or not isinstance(rows, list) or len(rows) != len(WIDTHS)
            or any(not isinstance(row, dict) for row in rows)
            or [row.get("trace") for row in rows] != traces):
        raise Stopped("Wrong observation scope.")
    return rows


def observe(client: Client, issue: str, inbox: str, inbox_key: str, destination: str, *, wait: bool = True) -> dict:
    origin(inbox, client.mode)
    token(inbox_key)
    if inbox == client.origin:
        raise Stopped("The test destination must be independent.")
    job = client.get("jobs", issue)
    if (job.get("destination") != code(destination) or [p["width"] for p in job["probes"]] != list(WIDTHS)
            or any(not re.fullmatch(r"[a-f0-9]{32}", p["trace"]) for p in job["probes"])
            or len({p["trace"] for p in job["probes"]}) != len(WIDTHS)):
        raise Stopped("Wrong destination or observation scope.")
    observed_by = job["now"]
    delay = (job["observeAfter"] - observed_by) / 1000
    if delay > 0:
        if not wait or delay > 301:
            raise Stopped("The observation window has not closed yet.")
        time.sleep(delay + 0.04)
        # Resume a read without claiming the browser a second time.
        current = client.get("jobs", issue)
        if current["run"] != job["run"] or current["revision"] != job["revision"]:
            raise Stopped("Observation changed. Recheck the current job.")
        observed_by = current["now"]
        if observed_by < job["observeAfter"]:
            raise Stopped("The observation window has not closed yet.")
    observations = []
    # The per-attempt digest includes its trace, so distinct digests alone
    # cannot establish distinct records. Compare identifiers in memory only.
    record_ids: set[str] = set()
    shared = False
    try:
        batch = read_pair(inbox, client.mode, inbox_key, [p["trace"] for p in job["probes"]])
    except Stopped:
        # Never fall back to stitching individual reads together. Report the
        # gap so an earlier sign-off can be withdrawn until it is resolved.
        batch = [{} for _ in WIDTHS]
    for pair, payload in zip(job["probes"], batch, strict=True):
        trace = pair["trace"]
        # The terminal list can attest to a conflict even when the attempted
        # record was rejected. Never turn this into a count of saved entries.
        if (payload.get("retryConflict") is True and payload.get("complete") is False
                and payload.get("trace") == trace and payload.get("events") == []
                and set(payload) == {"retryConflict", "complete", "trace", "events"}):
            observations.append({"width": pair["width"], "trace": trace, "available": False,
                                 "matches": 0, "other": 0, "digest": None, "retryConflict": True})
            continue
        try:
            result = inspect_events(payload, trace, destination, job["release"], mode=client.mode)
            if client.mode == "pilot" and payload["events"]:
                # The first report must not offer a positive review for an
                # entry outside the authorized interval, even before handover.
                start = pair.get("armedAt")
                if (type(start) is not int or start <= 0 or type(observed_by) is not int
                        or any(not start <= e["created"] <= observed_by < e["expires"]
                               for e in payload["events"])):
                    raise Stopped("Test record outside the observation window.")
            current_ids = {event["id"] for event in payload["events"]}
            shared |= not record_ids.isdisjoint(current_ids)
            record_ids.update(current_ids)
        except Stopped:
            result = {"available": False, "matches": 0, "other": 0, "digest": None}
        observations.append({"width": pair["width"], "trace": trace, **result})
    if shared:
        for row in observations:
            row["reused"] = True
    ack = client.post(issue, job["revision"], "receipts",
                      {"run": job["run"], "policy": receipt_policy(client.mode), "probes": observations})
    return {"id": issue, "revision": ack["revision"], "release": job["release"],
            **({"interrupted": True, "next": "Missing browser report. Reconcile with the owner before another run."}
               if job.get("interrupted") is True else {}),
            **({"recordReused": True} if shared else {}),
            "receipts": [{k: p[k] for k in ("width", "available", "matches", "other", "mapping", "retryConflict") if k in p}
                         for p in observations]}
