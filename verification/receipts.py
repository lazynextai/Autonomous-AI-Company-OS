"""Independent, read-only observer for a client-owned synthetic test inbox."""
from __future__ import annotations

import re
import time

from . import WIDTHS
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


def observe(client: Client, issue: str, inbox: str, inbox_key: str, destination: str, *, wait: bool = True) -> dict:
    origin(inbox, client.mode)
    token(inbox_key)
    if inbox == client.origin:
        raise Stopped("The test destination must be independent.")
    job = client.get("jobs", issue)
    if (job.get("destination") != code(destination) or [p["width"] for p in job["probes"]] != list(WIDTHS)
            or any(not re.fullmatch(r"[a-f0-9]{32}", p["trace"]) for p in job["probes"])):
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
    for pair in job["probes"]:
        trace = pair["trace"]
        try:
            response = request(inbox, client.mode, "/receipts/" + trace, key=inbox_key, limit=65536)
            if response.status != 200:
                raise Stopped("Receipt evidence unavailable.")
            result = inspect_events(response.json(), trace, destination, job["release"])
        except Stopped:
            result = {"available": False, "matches": 0, "other": 0, "digest": None}
        observations.append({"width": pair["width"], "trace": trace, **result})
    ack = client.post(issue, job["revision"], "receipts", {"run": job["run"], "probes": observations})
    return {"id": issue, "revision": ack["revision"], "release": job["release"],
            **({"interrupted": True, "next": "Missing browser report. Reconcile with the owner before another run."}
               if job.get("interrupted") is True else {}),
            "receipts": [{k: p[k] for k in ("width", "available", "matches", "other")} for p in observations]}
