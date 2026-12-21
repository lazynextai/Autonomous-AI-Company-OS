"""Offline delivery checks use invented settings and no network."""
from unittest.mock import AsyncMock

import pytest

from core.tools import connectors as c

EXAMPLES = {
    "slack": "https://hooks.slack.com/services/fake-path-only",
    "discord": "https://discordapp.com/api/webhooks/1/fake-path-only",
    "telegram": "123:fake-path-only:456",
    "nostr": "1" * 64 + "|wss://relay.invalid/fake-path-only",
}
ADDRESSES = [
    "https://discord.com./api/webhooks/demo",
    "https://ptb.discordapp.com/api/webhooks/demo",
    "https://hooks.SLACK.com:443/services/demo",
    "https://hooks.slack-gov.com/services/demo",
    "https://api.telegram.org/botDemo/sendMessage",
]


@pytest.fixture
def no_delivery(monkeypatch):
    for fn in ("consume_connector_daily_cap", "check_outbound", "check_decision", "_post"):
        monkeypatch.setattr(c, fn, AsyncMock(side_effect=AssertionError("unexpected call")))
    yield
    for fn in ("consume_connector_daily_cap", "check_outbound", "check_decision", "_post"):
        getattr(c, fn).assert_not_awaited()


@pytest.mark.anyio
@pytest.mark.parametrize("kind", EXAMPLES)
async def test_no_settings_or_external_work(monkeypatch, no_delivery, kind):
    lookup = AsyncMock(side_effect=AssertionError("no settings needed"))
    monkeypatch.setattr(c, "_credential", lookup)
    body = "never leave this machine"
    out = await c.call_connector(kind, body)
    assert out == {"ok": False, "status": 423, "paused": True, "error": "Company chat delivery is paused."}
    assert (await c._invoke(kind, body, c._DISPATCH[kind], EXAMPLES[kind])) == out
    assert (await c.call_connector(kind, body, dry_run="true"))["ok"] is False
    lookup.assert_not_awaited()


@pytest.mark.anyio
@pytest.mark.parametrize("url", ADDRESSES)
async def test_registered_destination_stops_without_link_in_error(monkeypatch, no_delivery, url):
    cred = url + "|invented-private-part"
    monkeypatch.setattr(c, "_credential", AsyncMock(return_value=cred))
    msg = {"text": "invented message"}
    out = await c.call_connector("webhook", msg)
    assert out["paused"] and out["status"] == 423
    assert "invented" not in str(out) and url not in str(out)
    assert await c._invoke("webhook", msg, c._DISPATCH["webhook"], cred) == out


@pytest.mark.anyio
@pytest.mark.parametrize("kind", EXAMPLES)
async def test_only_preview_is_allowed_and_redacted(monkeypatch, kind):
    monkeypatch.setattr(c, "_credential", AsyncMock(return_value=EXAMPLES[kind]))
    out = await c.call_connector(kind, {"text":"example"}, dry_run=True)
    assert out["preview_ok"] and "fake-path-only" not in str(out)
    assert c._DRY_SINK.get() is None
    assert (await c.call_connector(kind, "keep private"))["paused"]


def test_host_boundary_and_ordinary_service_names():
    for url in ("https://notslack.com/", "https://discord.com.example.invalid/x",
                "https://example.invalid/telegram.org", "https://example.invalid/?site=slack.com"):
        assert not c._chat_paused("webhook", url)
    for name in ("mattermost", "matrix", "teams", "brevo"):
        assert not c._chat_paused(name)


@pytest.mark.anyio
@pytest.mark.parametrize("targets", [None, [], ["*"], ["ALL"], ["telegram", "x"], ["Slack"], ["discord"],
                                     ["reddit", "NoStR"], "instagram", [17], ["slack,reddit"], [None]])
async def test_ambiguous_or_mixed_broadcast_is_held(monkeypatch, no_delivery, targets):
    no_lookup = AsyncMock(side_effect=AssertionError("unexpected settings lookup"))
    monkeypatch.setattr(c, "_credential", no_lookup)
    payload = {"text": "invented", "platforms": targets}
    assert (await c.call_connector("ayrshare", payload))["paused"]
    assert (await c._ayrshare(payload, "fake"))["paused"]
    no_lookup.assert_not_awaited()


@pytest.mark.anyio
@pytest.mark.parametrize("service", EXAMPLES)
async def test_resolve_relay_before_sending(monkeypatch, service):
    actions = []

    def handle(request):
        actions.append((request.method, request.url.path))
        return c.httpx.Response(200, json=[{"id": "a", "identifier": "linkedin"},
                                            {"id": "b", "provider": service}])

    monkeypatch.setattr(c, "_async_client", lambda **kw: c.httpx.AsyncClient(transport=c.httpx.MockTransport(handle)))
    sent = AsyncMock(return_value={"ok": True})
    monkeypatch.setattr(c, "_post", sent)
    for selection in ["*", "a,b", "b", "a,missing"]:
        result = await c._postiz("example", f"fake|{selection}|https://relay.invalid")
        assert result["paused"]
    assert actions == [("GET", "/public/v1/integrations")] * 4
    sent.assert_not_awaited()
    assert (await c._postiz("example", "fake|a|https://relay.invalid"))["ok"]
    assert [p["integration"]["id"] for p in sent.await_args.kwargs["json_body"]["posts"]] == ["a"]
    assert (await c._ayrshare({"text": "example", "platforms": ["reddit"]}, "fake"))["ok"]
    assert sent.await_args.kwargs["json_body"]["platforms"] == ["reddit"]


@pytest.mark.anyio
async def test_alternate_host_never_reaches_transport(monkeypatch):
    def never(**kw):
        raise AssertionError("unexpected network client")

    monkeypatch.setattr(c, "_async_client", never)
    for url in ADDRESSES:
        assert (await c._post(url, json_body={"text": "example"}))["paused"]


@pytest.mark.anyio
async def test_paused_chat_under_different_hook_name(monkeypatch, no_delivery):
    for name in ("teams", "matrix", "mattermost"):
        monkeypatch.setattr(c, "_credential", AsyncMock(return_value=EXAMPLES["slack"]))
        assert (await c.call_connector(name, "example"))["paused"]


@pytest.mark.anyio
async def test_hooks_do_not_forward_redirects(monkeypatch):
    requests = []

    async def reply(request):
        requests.append(str(request.url))
        return c.httpx.Response(307, headers={"Location": EXAMPLES["discord"]})

    async with c._async_client(3) as client:
        assert not client.follow_redirects
    monkeypatch.setattr(c, "_async_client", lambda **kw: c.httpx.AsyncClient(transport=c.httpx.MockTransport(reply)))
    test_url = "https://example.invalid/hook"
    response = await c._post(test_url, json_body={"text": "invented"})
    assert requests == [test_url] and response["status"] == 307 and not response["ok"]
