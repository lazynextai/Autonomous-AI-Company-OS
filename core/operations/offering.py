"""The agency offer is separate from the engineering record of a free tool."""

import json
from pathlib import Path

OFFER = json.loads(Path(__file__).with_name("offering.json").read_text(encoding="utf-8"))
NAME = OFFER["name"]
MISSION = OFFER["mission"]
COMPANION = OFFER["companion"]
CONTEXT = "\n".join(
    (NAME, MISSION, OFFER["work"], OFFER["limits"], OFFER["proposal"], COMPANION["purpose"])
)
