"""Prepare anonymised first-look decisions with a private matching key.

All identifiers used here are local, random and single-use. The coordinator
checks the original redacted evidence and identifies the independent people.
This can never sign off a job or write into a study.
"""
from __future__ import annotations

import base64
import csv
import hashlib
import io
import json
import secrets
from pathlib import Path

from ..report import private_file
from .evaluation import evaluate
from .schema import LIMIT, canonical, natural, need

PUBLIC = ("card", "browser", "destination")
LEGACY_REVIEW = ("card", "judgement", "reference")
REVIEW = (*PUBLIC, "judgement", "reference")
CHOICES = "advance|hold|unresolved"
LEGACY_FORMAT = "lazynext-blind-review/1"
FORMAT = "lazynext-blind-review/2"


def csv_text(fields, rows):
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=fields, extrasaction="ignore")
    writer.writeheader()
    writer.writerows(rows)
    return buffer.getvalue()


def review_page(cards, purpose):
    # Only the random card identifier and two controlled observations cross
    # this boundary. No method, reference, truth, verdict or project branding.
    data = json.dumps({
        "cards": [{k: c[k] for k in PUBLIC} for c in cards],
        "columns": REVIEW,
    }, ensure_ascii=True, separators=(",", ":")).replace("<", "\\u003c")
    folder = Path(__file__).parent
    code = (folder / "review.js").read_text()
    sig = base64.b64encode(hashlib.sha256(code.encode()).digest()).decode()
    return ((folder / "review.html").read_text()
            .replace("@purpose", "Practice only" if purpose == "training" else "Evidence only")
            .replace("@hash", sig).replace("@code", code).replace("@data", data))


def _inputs(book, tables, as_of, head, answers, version=FORMAT):
    result = evaluate(book, tables, as_of, head, answers)
    need(
        head and answers and result["answers_matched"]
        and result["gates"]["all_planned_attempts"]
        and result["gates"]["varied_order_and_distinct_resets"],
        "Use the two independent references and all scheduled attempts in order.",
    )
    need(not result["stop"], "Stop and review the exceptions before preparing any comparison.")
    blind = {t["ticket"] for t in tables["tickets"] if t["split"] == "blind"}
    need(
        not any(row["ticket"] in blind for row in tables["decisions"]),
        "Mask these observations before recording decisions.",
    )
    rows = sorted(
        (r for r in book["tables"]["attempts"] if r["ticket"].upper() in blind),
        key=lambda r: (r["ticket"].upper(), r["method"], r["repeat"]),
    )
    return canonical([version, head, answers, rows]), rows


def mask(directory, book, tables, as_of, head, answers):
    source, rows = _inputs(book, tables, as_of, head, answers)
    cards = [
        {
            "card": "R" + secrets.token_hex(12).upper(),
            **{field: r[field] for field in (*PUBLIC[1:], "ticket", "method", "repeat", "evidence_ref")},
        }
        for r in rows
    ]
    need(len({c["card"] for c in cards}) == len(rows), "Use a new unused set of cards.")
    secrets.SystemRandom().shuffle(cards)
    page = review_page(cards, book["purpose"])
    fingerprint = hashlib.sha256(page.encode()).hexdigest()
    key = {"format": FORMAT, "source": source, "cards": cards, "page": fingerprint}
    need(max(len(page.encode()), len(json.dumps(key, indent=2).encode())) <= LIMIT,
         "This review would exceed the local file limit.")
    directory.mkdir(parents=True, mode=0o700)
    private_file(directory / "Coordinator.json", json.dumps(key, indent=2))
    private_file(directory / "Review.html", page)
    private_file(directory / "Observations.csv", csv_text(PUBLIC, cards))
    private_file(directory / "Decisions.csv", csv_text(REVIEW, cards))
    private_file(directory / "Read first.txt", (
        "Private first look. This sheet cannot authorize a release.\n"
        "The coordinator keeps Coordinator.json and its separate reference private. "
        "Keep this folder unchanged. With permission, give the reviewer a copy of Review.html "
        "or copies of Observations.csv and Decisions.csv, plus the matching redacted evidence. "
        "Have them check the page fingerprint through a separate trusted route.\n"
        f"Review.html SHA-256 {fingerprint}\n"
        "Keep the two observation columns in the returned decision sheet. Only fill judgement "
        "and reference. Return the finished sheet separately. Hide names, methods, "
        "answer keys, times, order of attempts, previous decisions and identifying clues. "
        "Never provide the original book or the matching key.\n"
        "The independent reviewer records advance, hold or unresolved and a separate "
        "anonymous reference per card. Advance only when the redacted evidence supports it. "
        "Keep all cards. Resolve uncertainty before any real handover.\n"
    ))
    return canonical(key)


def match(directory, key_digest, responses, book, tables, as_of, head, answers, reviewer):
    """Return neutral observations. Deliberately no automatic decision import."""
    path = directory / "Coordinator.json"
    need(path.stat().st_size <= LIMIT, "Matching file is too large.")
    key = json.loads(path.read_text())
    need(isinstance(key, dict) and canonical(key) == key_digest and
         key.get("format") in (LEGACY_FORMAT, FORMAT) and isinstance(key.get("cards"), list),
         "Original observations or the private matching file changed.")
    legacy = key["format"] == LEGACY_FORMAT
    source, rows = _inputs(book, tables, as_of, head, answers, key["format"])
    need(key.get("source") == source, "Original observations changed.")
    cards = key["cards"]
    projected = {c["card"]: (c["browser"], c["destination"]) for c in cards}
    # Verify the actual handouts in addition to the coordinator's key. New
    # replies must also echo the observations, even when returned out of order.
    sheet = directory / "Observations.csv"
    need(sheet.is_file() and sheet.stat().st_size <= LIMIT and
         sheet.read_bytes() == csv_text(PUBLIC, cards).encode(),
         "Keep the original observation sheet unchanged.")
    if not legacy:
        page = directory / "Review.html"
        need(page.is_file() and page.stat().st_size <= LIMIT and
             hashlib.sha256(page.read_bytes()).hexdigest() == key.get("page"),
             "The private review page is missing or changed.")
    columns = LEGACY_REVIEW if legacy else REVIEW
    reviewer = natural(reviewer, "code")
    involved = {r["ticket"].upper() for r in rows}
    prior = set()
    for tab, field in (("attempts", "operator"), ("labels", "reviewer")):
        for r in tables[tab]:
            if r["ticket"] in involved:
                need(reviewer != r[field], "Use a reviewer outside the study teams.")
            prior.add(r["evidence_ref"])
    need(responses.stat().st_size <= LIMIT, "Review file is too large.")
    outcomes = {}
    with responses.open("r", encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        need(reader.fieldnames == list(columns), "Use the supplied decision headings.")
        for r in reader:
            need(set(r) == set(columns) and all(r.values()), "Complete every review row.")
            code = natural(r["card"], "code")
            if not legacy:
                need(projected.get(code) == (r["browser"], r["destination"]),
                     "A returned observation differs from the original card.")
            evidence = natural(r["reference"], "code")
            need(code not in outcomes and evidence not in prior,
                 "Use one decision per card with a distinct review reference.")
            prior.add(evidence)
            outcomes[code] = (natural(r["judgement"], CHOICES), evidence)
    need(len(rows) == len(cards) == len(outcomes) and {r["card"] for r in cards} == set(outcomes),
         "The returned set of cards does not match the original.")
    source_rows = {(r["ticket"], r["method"], r["repeat"]): r for r in rows}
    result = []
    for c in cards:
        pos = (c["ticket"], c["method"], c["repeat"])
        row = source_rows.pop(pos, None)
        need(row and all(row[k] == c[k] for k in ("browser", "destination", "evidence_ref")),
             "A masked card does not match an attempt.")
        decision, ref = outcomes[c["card"]]
        result.append({
            **{k: row[k] for k in ("ticket", "method", "repeat", "evidence_ref")},
            "reviewer": reviewer, "judgement": decision, "review_ref": ref,
            "check": "disagreement" if decision != {
                "pass": "advance", "block": "hold", "unknown": "unresolved",
            }[row["verdict"]] else "aligned",
        })
    result.sort(key=lambda r: (r["ticket"], int(r["repeat"]), r["method"]))
    return {
        "purpose": book["purpose"],
        "judgements": len(result),
        "disagreements": sum(r["check"] == "disagreement" for r in result),
        "unresolved": sum(r["judgement"] == "unresolved" for r in result),
        "can_approve": False,
        "returned_observations_checked": not legacy,
        "instruction": (
            ("The old sheet did not return its observations. Check them independently. " if legacy else "")
            + "Keep every disagreement. Check all evidence with an independent person before recording a decision."
        ),
        "observations": result,
    }
