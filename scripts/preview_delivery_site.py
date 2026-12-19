"""Prepare an offline copy of the pilot pages. No tracking, origin server or live requests."""
from __future__ import annotations

import argparse
import re
from pathlib import Path

PUBLIC = Path(__file__).resolve().parents[1] / "marketing/public"
PAGES = ("index", "sample", "pilot", "benchmark", "docs", "legal", "terms", "privacy", "pricing")
ASSETS = ("routing.json", "confirmation.png", "sample.json", "benchmark.json", "connectors.json", "site.css", "site.js", "favicon.svg", "favicon.png", "signup-review.png")


def relocate(match):
    attribute, path, anchor = match.groups()
    name = path or "index"
    if name in PAGES:
        target = f"{name}.html"
    elif name in ASSETS:
        target = name
    else:
        target = "https://lazynext.com/" + name
    return f'{attribute}="{target}{anchor or ""}"'


def preview(target: Path):
    target.mkdir(parents=True, exist_ok=False)
    for name in ASSETS:
        (target / name).write_bytes((PUBLIC / name).read_bytes())
    for page in PAGES:
        source = (PUBLIC / (page + ".html")).read_text()
        html = re.sub(r'(href|src)="/([^"#]*)(#[^"]*)?"', relocate, source)
        html = html.replace("<title>", "<title>Local preview · ")
        (target / (page + ".html")).write_text(html)
    print(target / "index.html")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    preview(parser.parse_args().directory)
