"""Independent, read-only observer for a client-owned synthetic test inbox."""
from __future__ import annotations

import json
import re
import time

from . import RECEIPT_POLICY, WIDTHS
from .transport import Client, Stopped, checksum, code, origin, request, token


def inspect_events(payload: dict, trace: str, destination: str, release: str) -> dict:
    """Count business records, not retries of a receipt notification."""
    if (set(payload) != {"trace", "complete", "events"} or payload["trace"] != trace
            or payload["complete"] is not True or not isinstance(payload["events"], list)
            or len(payload["events"]) > 256):
        raise Stopped("Incomplete observation.")
    events = set()
    for event in payload["events"]:
        if not isinstance(event, dict) or set(event) != {"id", "destination", "release"}:
            raise Stopped("Unexpected event fields.")
        events.add((code(event["id"]), code(event["destination"]), code(event["release"])))
    matches = sum((d, r) == (destination, release) for _, d, r in events)
    return {"available": True, "matches": matches, "other": len(events) - matches,
            "digest": checksum([trace, sorted(events)])}


def read_pair(inbox: str, mode: str, inbox_key: str, traces: list[str]) -> list[dict]:
    """One read-only request. Two independent reads cannot establish a common state."""
    response = request(inbox, mode, "/observations", key=inbox_key,
                       data=json.dumps({"traces": traces}).encode(), limit=131072)
    if response.status != 200:
        raise Stopped("Receipt evidence unavailable.")
    packet = response.json()
    rows = packet.get("probes")
    if (set(packet) != {"policy", "probes"} or packet.get("policy") != RECEIPT_POLICY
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
    delay = (job["observeAfter"] - job["now"]) / 1000
    if delay > 0:
        if not wait or delay > 301:
            raise Stopped("The observation window has not closed yet.")
        time.sleep(delay + 0.04)
        # Resume a read without claiming the browser a second time.
        current = client.get("jobs", issue)
        if current["run"] != job["run"] or current["revision"] != job["revision"]:
            raise Stopped("Observation changed. Recheck the current job.")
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
        try:
            result = inspect_events(payload, trace, destination, job["release"])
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
                      {"run": job["run"], "policy": RECEIPT_POLICY, "probes": observations})
    return {"id": issue, "revision": ack["revision"], "release": job["release"],
            **({"interrupted": True, "next": "Missing browser report. Reconcile with the owner before another run."}
               if job.get("interrupted") is True else {}),
            **({"recordReused": True} if shared else {}),
            "receipts": [{k: p[k] for k in ("width", "available", "matches", "other")} for p in observations]}
