"""Client-controlled preview checks. Importing this package starts no jobs."""

PROTOCOL = "journey/1"
RUNNER_VERSION = "1.2.0"
RECEIPT_POLICY = "pair/1"
WIDTHS = (390, 1280)
# Additional layout samples on the already loaded preview. Never arm a POST
# for these widths. Keep these constants in sync with delivery/model.ts.
DISPLAY_WIDTHS = (340, 768, 1440)
STABLE_MS = 2500
