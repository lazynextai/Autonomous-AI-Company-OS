"""Serper out-of-credits breaker (2026-12-14).

Measured live: the Serper account ran dry and every `search_web()` call still
spent a round-trip on a provider that was guaranteed to return 400 "Not enough
credits" — 151 such calls in one day, each one delaying the free providers that
actually answered. The breaker must pause Serper for an hour after such an
answer, and must NOT pause it on unrelated failures (a 500 or a timeout could
be transient; skipping a healthy paid provider for an hour would be worse than
the problem being fixed).
"""

import httpx
import pytest

from core.tools import search_tool


class _Resp:
    def __init__(self, status_code: int, text: str = "", payload: dict | None = None):
        self.status_code = status_code
        self.text = text
        self._payload = payload or {}

    def json(self) -> dict:
        return self._payload


class _Client:
    """Records calls; serves one scripted response."""

    def __init__(self, resp: _Resp):
        self.resp = resp
        self.calls = 0

    async def post(self, *_a, **_kw):
        self.calls += 1
        return self.resp


@pytest.fixture(autouse=True)
def _reset_breaker(monkeypatch):
    monkeypatch.setattr(search_tool, "_serper_dry_until", 0.0)
    monkeypatch.setattr(
        search_tool, "get_settings",
        lambda: type("S", (), {"serper_api_key": "test-key"})(),
    )
    yield
    monkeypatch.setattr(search_tool, "_serper_dry_until", 0.0)


@pytest.mark.asyncio
async def test_out_of_credits_pauses_serper_for_an_hour():
    client = _Client(_Resp(400, text='{"message":"Not enough credits","statusCode":400}'))

    first = await search_tool._search_serper(client, "q", 5)
    assert first == []
    assert client.calls == 1
    assert search_tool._serper_dry_until > 0

    # Second call in the same window must not touch the network at all.
    second = await search_tool._search_serper(client, "q", 5)
    assert second == []
    assert client.calls == 1, "a dry Serper must be skipped, not retried"


@pytest.mark.asyncio
async def test_402_also_trips_the_breaker():
    client = _Client(_Resp(402, text="payment required"))
    await search_tool._search_serper(client, "q", 5)
    assert search_tool._serper_dry_until > 0


@pytest.mark.asyncio
async def test_transient_failure_does_not_pause_serper():
    client = _Client(_Resp(500, text="upstream boom"))
    await search_tool._search_serper(client, "q", 5)
    assert search_tool._serper_dry_until == 0.0

    # And the next call is allowed through.
    client.resp = _Resp(200, payload={"organic": [{"link": "https://x.test", "title": "t", "snippet": "s"}]})
    hits = await search_tool._search_serper(client, "q", 5)
    assert client.calls == 2
    assert hits and hits[0]["url"] == "https://x.test"


@pytest.mark.asyncio
async def test_healthy_serper_returns_results_and_stays_enabled():
    client = _Client(_Resp(200, payload={"organic": [{"link": "https://a.test", "title": "A", "snippet": "S"}]}))
    hits = await search_tool._search_serper(client, "q", 5)
    assert [h["url"] for h in hits] == ["https://a.test"]
    assert search_tool._serper_dry_until == 0.0
