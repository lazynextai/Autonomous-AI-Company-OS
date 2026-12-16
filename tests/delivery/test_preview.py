"""Exercise the browser, preview application, test inbox and release referee together."""

import json
from types import SimpleNamespace

import pytest

from verification.browser import run_browser
from verification.rehearsal import run
from verification.transport import Stopped


def test_reference_preview_captures_only_the_synthetic_acknowledgement(tmp_path):
    folder = tmp_path / "reference"
    data = run(folder)
    assert data["same_visible_result"]
    assert data["customers"] == data["reviewers"] == 0
    assert json.loads((folder / "comparison.json").read_text())["customers"] == 0
    for index, result in enumerate(data["cases"]):
        assert result["browser"] == ["confirmed", "confirmed"]
        assert result["status"] == ("blocked", "verified")[index]
        assert [item["matches"] for item in result["receipts"]] == [index] * 2
        assert [item["other"] for item in result["receipts"]] == [1 - index] * 2
        text = (folder / (result["case"] + ".html")).read_text()
        assert "127.0.0.1" not in text and "@lazynext.invalid" not in text
        for width in (390, 1280):
            png = folder / f"{result['case']}-{width}.png"
            assert png.stat().st_mode & 0o077 == 0
            assert png.read_bytes().startswith(b"\x89PNG")


def test_no_image_capture_on_a_real_client():
    with pytest.raises(Stopped, match="disposable local"):
        run_browser(
            SimpleNamespace(mode="pilot"),
            "issue",
            "https://preview.example.invalid",
            capture_fixture=lambda *_: pytest.fail("Must refuse before preview access"),
        )
