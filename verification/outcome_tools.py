"""Bundle blank, offline owner tools. No runtime data or local paths."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path

from .fixtures import ROOT
from .study.fieldbook import _page

HERE = Path(__file__).parent / "outcomes"
TOOLS = {
    "desk": (
        "Decisions",
        "Check the business result",
        "Start with the most urgent case. Compare what was agreed with what a separate observer recorded.",
        [
            "check.mjs",
            "examples.mjs",
            "input.mjs",
            "pack.mjs",
            "summary.mjs",
            "desk.js",
            "references.js",
            "builder.js",
        ],
    ),
    "observer": (
        "Observer",
        "Record independent evidence",
        "Use authorized test records only. Keep this file separate from the person who planned the work.",
        ["input.mjs", "check.mjs", "references.js", "observer.js"],
    ),
    "monthly": (
        "Monthly",
        "Plan and review monthly work",
        "Try seven types of work and see whether the time, cost and buyer’s savings fit. No payments, subscriptions or services start here.",
        ["input.mjs", "monthly.mjs", "monthly-ui.js"],
    ),
}


def outcome_tool(name, standalone=False):
    _, title, intro, source = TOOLS[name]
    body = (HERE / f"{name}.html").read_text()
    if standalone:
        body = re.sub(r'^<p><a href="[^"]+\.html">.*</p>$', "", body, flags=re.M)
        if 'href="' in body:
            raise ValueError("Unexpected link in standalone tool")
    js = "\n".join((HERE / file).read_text() for file in source)
    js = re.sub(r"^import [^;\n]+;|^export ", "", js, flags=re.M)
    if re.search(
        r"</script|^\s*(?:import|export)\s|\b(?:fetch|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|indexedDB|WebSocket)\b",
        js,
        re.I | re.M,
    ):
        raise ValueError("Unexpected external dependency")
    html = _page(
        title,
        f"""
<header class="top"><div class="word">Lazynext <span>/ Owner tools</span></div>
<strong>Private · Offline</strong></header><main id="main" tabindex="-1">
<p class="kicker">Independent review</p>
<h1>{title}</h1><p class="lead">{intro}</p>
<noscript>Open this file in a browser with JavaScript enabled.</noscript>
{body}
<p>Files stay on this device. Opening another file or closing the page can clear your work. Protect downloaded copies and remove them on the agreed date.</p>
</main>""",
        f'<script type="module">\n{js}\n</script>',
    )
    style = (HERE / "tools.css").read_text()
    return html.replace("</style>", "\n" + style + "</style>", 1)


def generate(check=False):
    hashes = {}
    for tool, (name, *_) in TOOLS.items():
        path = ROOT / "workspace/public" / f"{name.lower()}.txt"
        built = outcome_tool(tool, standalone=True).encode()
        hashes[name.lower()] = hashlib.sha256(built).hexdigest()
        if check:
            if path.read_bytes() != built:
                raise ValueError("Run python -m verification.outcome_tools")
        else:
            path.write_bytes(built)
    manifest = ROOT / "workspace/public/toolhash.js"
    body = "export const tools = " + json.dumps(hashes, indent=2) + ";\n"
    if check:
        if body != manifest.read_text():
            raise ValueError("Regenerate owner tool checksums")
    else:
        manifest.write_text(body)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    generate(parser.parse_args().check)
