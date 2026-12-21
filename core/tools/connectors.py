"""Connector library — situational third-party services.

Credentials are set in the dashboard (Settings → Connector library) and stored
in Cloudflare KV under `conn:<id>`. Each connector resolves its credential from
KV (falling back to a matching env var) and performs its canonical action.
Nothing is active until a credential is connected.
"""

import contextvars
import datetime
from typing import Any

import re

import httpx
import structlog

from core.config import get_settings
from core.tools.connector_capabilities import CONNECTOR_CAPABILITIES, capability_of
from core.tools.connector_rate_limits import (
    cap_resets_at,
    consume_connector_daily_cap,
    peek_connector_daily_cap,
)
from core.tools.decision_gate import check_decision
from core.tools.outbound_breakers import check_outbound
from core.quality.copy_quality import (
    COPY_CONNECTORS,
    blocking_findings,
    extract_copy_text,
    findings_to_dicts,
    format_copy_feedback,
    scan_copy,
    warning_findings,
)

logger = structlog.get_logger(__name__)

# --- Dry-run transport capture --------------------------------------------
# A preview must render exactly what a real dispatch sends, so a dry run is not
# a second renderer that could drift — it is the same code path with the
# transport swapped. `_async_client()` hands back a client whose transport
# records the request and returns a stub instead of opening a socket, and every
# dispatch function builds its client through it. Nothing a dry run reaches can
# therefore touch a provider.
#
# The sink travels in a ContextVar rather than an argument because the ~45
# dispatch functions each have their own `(payload, cred)` signature; threading
# a sink through all of them would be 45 signature changes for one feature.
# ContextVars are per-task, so a concurrent real dispatch outside this context
# still gets a real client.
_DRY_SINK: contextvars.ContextVar[list[dict[str, Any]] | None] = contextvars.ContextVar(
    "connector_dry_run_sink", default=None
)

# Permissive stub body: sequential branches read ids out of the previous
# response (bluesky session → record, lemmy login → post, postiz integrations →
# post, github /user → file), so the stub has to carry the field names they
# look for or the preview would stop at step one and report a shape the real
# send never produces. The values are obviously fake on purpose.
_DRY_STUB: dict[str, Any] = {
    "id": "dry-run",
    "request_status": "SUCCESS",
    "uri": "dry-run",
    "cid": "dry-run",
    "post_id": 1,
    "access_token": "dry-run",
    "accessJwt": "dry-run",
    "refreshJwt": "dry-run",
    "jwt": "dry-run",
    "did": "did:plc:dryrun",
    "handle": "dryrun.invalid",
    "login": "dryrun",
    "status": 0,
    "response": {"post_id": 1},
    "data": {"id": "dry-run"},
    "integrations": [{"id": "dry-run-integration", "identifier": "dry-run"}],
    "placeholders": [{"name": "signer"}],
}


class _DryTransport(httpx.AsyncBaseTransport):
    """Records the request, returns a stub, opens no socket."""

    def __init__(self, sink: list[dict[str, Any]]) -> None:
        self._sink = sink

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        try:
            raw = request.content
        except Exception:  # streaming bodies the preview cannot wait on
            raw = b""
        body = raw.decode("utf-8", "replace") if raw else None
        if body is not None and len(body) > 20000:
            body = body[:20000] + "…"
        self._sink.append({
            "step": len(self._sink) + 1,
            "method": request.method,
            "url": str(request.url),
            "headers": {k.lower(): v for k, v in request.headers.items()},
            "body": body,
        })
        headers = {"content-type": "application/json"}
        # youtube reads `location` to continue its resumable upload.
        headers["location"] = "https://dry-run.invalid/upload/session"
        # reddit's session-cred branch mints token_v2 from a Set-Cookie on any
        # authed page load; without it the preview stops at "session expired".
        if request.url.host.endswith("reddit.com"):
            headers["set-cookie"] = "token_v2=dry-run"
        return httpx.Response(200, json=_DRY_STUB, headers=headers, request=request)


def _async_client(timeout: float) -> httpx.AsyncClient:
    """Client factory for dispatch paths — the only place the dry-run
    transport is installed. `_credential()` deliberately does NOT use it: the
    KV lookup must stay real so a preview can tell whether it would even run."""
    sink = _DRY_SINK.get()
    if sink is None:
        return httpx.AsyncClient(timeout=timeout)
    return httpx.AsyncClient(timeout=timeout, transport=_DryTransport(sink))


async def _credential(connector_id: str) -> str | None:
    """Resolve a connector credential: KV `conn:<id>` → env `CONN_<ID>`."""
    s = get_settings()
    # Env var fallback first (e.g. CONN_X), then the worker KV store.
    # brevo additionally accepts the platform BREVO_API_KEY — the same
    # resolution the worker's brevoSend uses, so send capability == status.
    import os
    env_val = os.environ.get(f"CONN_{connector_id.upper()}")
    if not env_val and connector_id == "brevo":
        env_val = os.environ.get("BREVO_API_KEY")
    if env_val:
        return env_val
    if s.cloudflare_api_url and s.cloudflare_api_token:
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                r = await client.post(
                    f"{s.cloudflare_api_url.rstrip('/')}/kv/get",
                    headers={
                        "authorization": f"Bearer {s.cloudflare_api_token}",
                        "content-type": "application/json",
                    },
                    json={"key": f"conn:{connector_id}"},
                )
                if r.status_code == 200:
                    return r.json().get("value")
        except Exception as e:
            logger.error("connector_credential_lookup_failed", id=connector_id, error=str(e))
    return None


_CHAT_ROUTES = frozenset({"discord", "slack", "telegram", "nostr"})
_CHAT_DOMAINS = ("discord.com", "discordapp.com", "slack.com", "slack-gov.com", "telegram.org")


def _chat_destination(address: str) -> bool:
    """Match a host, never a substring in the request path or query."""
    try:
        host = httpx.URL(address).host.rstrip(".").lower()
    except (httpx.InvalidURL, ValueError):
        return False
    return any(host == d or host.endswith("." + d) for d in _CHAT_DOMAINS)


def _chat_paused(connector_id: str, cred: str = "") -> bool:
    return connector_id.strip().lower() in _CHAT_ROUTES or (
        connector_id in {"webhook", "teams", "mattermost", "matrix"} and bool(cred) and _chat_destination(cred.partition("|")[0])
    )


def _paused_batch(targets: Any) -> bool:
    if not isinstance(targets, list) or not targets:
        return True
    return any(
        not isinstance(item, str) or not re.fullmatch(r"[A-Za-z0-9_-]+", item)
        or item.lower() == "all" or _chat_paused(item) for item in targets
    )


def _paused_result() -> dict[str, Any]:
    return {"ok": False, "status": 423, "paused": True, "error": "Company chat delivery is paused."}


async def _post(url: str, *, headers: dict | None = None, json_body: Any = None,
                data: Any = None, auth: tuple | None = None, method: str = "POST") -> dict[str, Any]:
    if _DRY_SINK.get() is None and _chat_destination(url):
        return _paused_result()
    async with _async_client(timeout=20.0) as client:
        r = await client.request(method, url, headers=headers, json=json_body, data=data, auth=auth)
        if r.is_redirect:
            return {"status": r.status_code, "ok": False, "error": "Callback redirect held for review."}
        try:
            body = r.json()
        except Exception:
            body = {"raw": r.text[:500]}
        return {"status": r.status_code, "ok": r.status_code < 400, "body": body}


# --- Social posting -------------------------------------------------------
def _text_of(payload: Any) -> str:
    """The message text of a dispatch payload.

    `call_connector` takes `dict | str`; the worker's contract is `{text}` for
    socials, but a number of the fleet dispatchers were written against a bare
    string. Normalizing at one seam keeps both call shapes working and stops a
    dict from being serialized AS the message body.
    """
    if isinstance(payload, str):
        return payload
    if isinstance(payload, dict):
        return str(payload.get("text") or "")
    return str(payload or "")


def _as_dispatch_arg(fn: Any, payload: dict[str, Any] | str) -> Any:
    """Coerce a payload for dispatchers whose first parameter is `text`.

    Thirteen of the `_DISPATCH` functions take a bare string and the rest take
    the payload dict. `call_connector` cannot know which from its own
    signature, so the shape is read from the target. Applied in `_invoke`, it
    covers real sends and dry runs identically — a preview can never render a
    body the real path would not build.
    """
    import inspect

    try:
        params = list(inspect.signature(fn).parameters)
    except (TypeError, ValueError):  # pragma: no cover - builtins/exotics
        return payload
    return _text_of(payload) if params and params[0] == "text" else payload


async def _x(text: str, cred: str) -> dict:
    text = _text_of(text)
    # cred: OAuth2 user bearer — or durable OAuth1 quad "ck|cs|at|ats"
    # (consumer key|secret + access token|secret; never expires).
    if "|" in cred:
        import base64, hashlib, hmac, secrets, time, urllib.parse
        ck, cs, at, ats = cred.split("|")[:4]
        enc = lambda s: urllib.parse.quote(str(s), safe="")
        params = {
            "oauth_consumer_key": ck,
            "oauth_nonce": secrets.token_hex(16),
            "oauth_signature_method": "HMAC-SHA1",
            "oauth_timestamp": str(int(time.time())),
            "oauth_token": at,
            "oauth_version": "1.0",
        }
        api = "https://api.x.com/2/tweets"
        base = "POST&" + enc(api) + "&" + enc(
            "&".join(f"{enc(k)}={enc(params[k])}" for k in sorted(params))
        )
        key = (enc(cs) + "&" + enc(ats)).encode()
        params["oauth_signature"] = base64.b64encode(
            hmac.new(key, base.encode(), hashlib.sha1).digest()
        ).decode()
        auth = "OAuth " + ", ".join(
            f'{enc(k)}="{enc(params[k])}"' for k in sorted(params)
        )
        return await _post(api, headers={"authorization": auth}, json_body={"text": text})
    return await _post(
        "https://api.x.com/2/tweets",
        headers={"authorization": f"Bearer {cred}"},
        json_body={"text": text},
    )


async def _linkedin(text: str, cred: str) -> dict:
    text = _text_of(text)
    # cred: "<access_token>" or "<access_token>:<author>" where author is a
    # full urn ("urn:li:person:x" from the OAuth flow, "urn:li:organization:x")
    # or a bare numeric org id.
    token, _, suffix = cred.partition(":")
    author = suffix if suffix.startswith("urn:") else f"urn:li:organization:{suffix or 'lazynext'}"
    # Posts API (the ugcPosts replacement) — versioned, requires the
    # Linkedin-Version pin + Rest.li protocol header.
    return await _post(
        "https://api.linkedin.com/rest/posts",
        headers={
            "authorization": f"Bearer {token}",
            "x-restli-protocol-version": "2.0.0", "linkedin-version": "202609",
        },
        json_body={
            "author": author,
            "commentary": text,
            "visibility": "PUBLIC",
            "lifecycleState": "PUBLISHED",
            "isReshareDisabledByAuthor": False,
            "distribution": {
                "feedDistribution": "MAIN_FEED",
                "targetEntities": [],
                "thirdPartyDistributionChannels": [],
            },
        },
    )


async def _meta(payload: dict, cred: str) -> dict:
    # cred format: "<access_token>:<ad_account_id>"
    if isinstance(payload, str):
        payload = {"text": payload}
    token, _, acct = cred.partition(":")
    ad = {"name": (payload.get("text") or "")[:120],
          "access_token": token, "status": "PAUSED"}
    if payload.get("adset_id"):
        ad["adset_id"] = str(payload["adset_id"])
    if payload.get("creative_id"):
        ad["creative"] = {"creative_id": str(payload["creative_id"])}
    return await _post(
        f"https://graph.facebook.com/v25.0/act_{acct}/ads",
        json_body=ad,
    )


async def _facebook(text: str, cred: str) -> dict:
    # cred: "<page_access_token>:<page_id>" — organic Page post (unpaid reach,
    # unlike meta which is the paid Ads API).
    token, _, page = cred.partition(":")
    if not page:
        return {"ok": False, "error": "conn:facebook must be '<page_access_token>:<page_id>'"}
    return await _post(
        f"https://graph.facebook.com/v25.0/{page}/feed",
        json_body={"message": text, "access_token": token},
    )


async def _instagram(payload: dict, cred: str) -> dict:
    # cred: "<access_token>:<ig_user_id>" — IG can only publish media:
    # payload needs {text: caption, image_url: <public https image>}.
    token, _, uid = cred.partition(":")
    image = payload.get("image_url") or ""
    if not uid or not image:
        return {"ok": False, "error": "instagram requires image_url in payload — IG has no text-only posts"}
    c = await _post(
        f"https://graph.facebook.com/v25.0/{uid}/media",
        json_body={"image_url": image, "caption": payload.get("text", ""), "access_token": token},
    )
    if not c.get("ok"):
        return c
    return await _post(
        f"https://graph.facebook.com/v25.0/{uid}/media_publish",
        json_body={"creation_id": (c.get("body") or {}).get("id"), "access_token": token},
    )


async def _threads(text: str, cred: str) -> dict:
    # cred: "<access_token>:<threads_user_id>" — create container, then publish.
    token, _, uid = cred.partition(":")
    if not uid:
        return {"ok": False, "error": "conn:threads must be '<access_token>:<threads_user_id>'"}
    c = await _post(
        f"https://graph.threads.net/v1.0/{uid}/threads",
        json_body={"media_type": "TEXT", "text": text, "access_token": token},
    )
    if not c.get("ok"):
        return c
    return await _post(
        f"https://graph.threads.net/v1.0/{uid}/threads_publish",
        json_body={"creation_id": (c.get("body") or {}).get("id"), "access_token": token},
    )


async def _bluesky(text: str, cred: str) -> dict:
    # cred: "<handle.bsky.social>:<app_password>" — session token then post.
    handle, _, app_pw = cred.partition(":")
    sess = await _post(
        "https://bsky.social/xrpc/com.atproto.server.createSession",
        json_body={"identifier": handle, "password": app_pw},
    )
    if not sess.get("ok"):
        return sess
    s = sess.get("body") or {}
    return await _post(
        "https://bsky.social/xrpc/com.atproto.repo.createRecord",
        headers={"authorization": f"Bearer {s.get('accessJwt')}"},
        json_body={
            "repo": s.get("did"), "collection": "app.bsky.feed.post",
            "record": {"$type": "app.bsky.feed.post", "text": text,
                       "createdAt": __import__('datetime').datetime.now(__import__('datetime').timezone.utc).isoformat()},
        },
    )


async def _mastodon(text: str, cred: str) -> dict:
    # cred: "<instance_host>:<access_token>" — host without scheme.
    host, _, token = cred.partition(":")
    if not host or not token:
        return {"ok": False, "error": "conn:mastodon must be '<instance_host>:<access_token>'"}
    return await _post(
        f"https://{host}/api/v1/statuses",
        headers={"authorization": f"Bearer {token}"},
        json_body={"status": text, "visibility": "public"},
    )


async def _reddit(payload: dict, cred: str) -> dict:
    # Two credential shapes:
    #   a) "<client_id>:<client_secret>:<username>:<password>:<subreddit>" —
    #      script-app OAuth, then self-post.
    #   b) "<reddit_session>:<loid>:<subreddit>" — web session cookies.
    #      Script-app creation is silently dropped on low-karma accounts,
    #      but the first-party web session mints a fresh 24h token_v2 via
    #      Set-Cookie on any authed page load, and oauth.reddit.com accepts
    #      it for /api/submit (no captcha on that path).
    # Payload 'to' overrides the subreddit, 'body' overrides the post body
    # (text is the title).
    parts = cred.split(":")
    if len(parts) == 3:
        sess, loid, sr = parts
        if not (payload.get("text") or ""):
            return {"ok": False, "error": "text required"}
        async with _async_client(timeout=20.0) as client:
            page = await client.get(
                "https://www.reddit.com/",
                headers={
                    "cookie": f"reddit_session={sess}; loid={loid}",
                    "user-agent": "lazynext/1.0",
                },
            )
        tv = next(
            (h for h in page.headers.get_list("set-cookie")
             if h.startswith("token_v2=")),
            "",
        )
        at = tv.split("token_v2=", 1)[1].split(";")[0] if tv else ""
        if not at:
            return {"ok": False, "status": page.status_code,
                    "error": "reddit session did not mint token_v2 — reddit_session may be expired or IP-bound"}
        return await _post(
            "https://oauth.reddit.com/api/submit",
            headers={"authorization": f"Bearer {at}", "user-agent": "lazynext/1.0"},
            data={
                "sr": payload.get("to") or sr,
                "title": (payload.get("text") or "")[:300],
                "text": payload.get("body") or payload.get("text") or "",
                "kind": "self", "api_type": "json",
            },
        )
    if len(parts) < 5:
        return {"ok": False, "error": "conn:reddit must be '<client_id>:<client_secret>:<username>:<password>:<subreddit>' or '<reddit_session>:<loid>:<subreddit>'"}
    cid, secret, user, pw, sr = parts[0], parts[1], parts[2], parts[3], parts[4]
    tok = await _post(
        "https://www.reddit.com/api/v1/access_token",
        auth=(cid, secret),
        headers={"user-agent": "lazynext/1.0"},
        data={"grant_type": "password", "username": user, "password": pw},
    )
    if not tok.get("ok"):
        return tok
    at = (tok.get("body") or {}).get("access_token")
    return await _post(
        "https://oauth.reddit.com/api/submit",
        headers={"authorization": f"Bearer {at}", "user-agent": "lazynext/1.0"},
        data={
            "sr": payload.get("to") or sr,
            "title": (payload.get("text") or "")[:300],
            "text": payload.get("body") or payload.get("text") or "",
            "kind": "self", "api_type": "json",
        },
    )


async def _pinterest(payload: dict, cred: str) -> dict:
    # cred: "<access_token>:<board_id>" — every pin requires media, so
    # image_url is mandatory (a bare link pin 400s at Pinterest).
    token, _, board = cred.partition(":")
    if not board:
        return {"ok": False, "error": "conn:pinterest must be '<access_token>:<board_id>'"}
    if not payload.get("image_url"):
        return {"ok": False, "error": "pinterest requires image_url — every pin needs media_source"}
    return await _post(
        "https://api.pinterest.com/v5/pins",
        headers={"authorization": f"Bearer {token}"},
        json_body={
            "board_id": board,
            "title": (payload.get("text") or "")[:100],
            "description": payload.get("text") or "",
            "link": payload.get("link") or "https://checker.lazynext.com",
            "media_source": {"source_type": "image_url", "url": payload["image_url"]},
        },
    )


async def _vk(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: "<access_token>:<owner_id>" — vk.com/dev standalone app token;
    # owner_id negative for communities ('-123456' posts to the group wall),
    # positive for a user wall.
    token, _, owner = cred.partition(":")
    if not owner:
        return {"ok": False, "error": "conn:vk must be '<access_token>:<owner_id>'"}
    result = await _post(
        "https://api.vk.com/method/wall.post",
        data={
            "access_token": token, "owner_id": owner,
            "message": payload.get("text") or "",
            "from_group": 1 if owner.startswith("-") else 0, "v": "5.199",
        },
    )
    failure = result.get("body", {}).get("error")
    if failure:
        result["ok"] = False
        result["error"] = (
            f"VK API error {failure.get('error_code', 'unknown')}: "
            f"{failure.get('error_msg', 'request rejected')}"
        )
    elif isinstance(failure, dict):
        result["ok"] = False
        result["error"] = "VK API error unknown: request rejected"
    return result


# --- Chat / messaging communities ----------------------------------------

async def _discord(text: str, cred: str) -> dict:
    # cred: full channel webhook URL — no app review needed.
    return await _post(cred, json_body={"content": text})


async def _slack(text: str, cred: str) -> dict:
    # cred: full incoming-webhook URL — or "xoxb-<token>:<channel_id>"
    # (chat.postMessage; bot must be invited to the channel).
    if cred.startswith("xoxb-"):
        token, _, channel = cred.rpartition(":")
        if not channel:
            return {"ok": False, "error": "conn:slack bot cred must be 'xoxb-<token>:<channel_id>'"}
        return await _post(
            "https://slack.com/api/chat.postMessage",
            headers={"authorization": f"Bearer {token}"},
            json_body={"channel": channel, "text": text},
        )
    return await _post(cred, json_body={"text": text})


async def _telegram(text: str, cred: str) -> dict:
    # cred: "<bot_token>:<chat_id>" — bot must be admin/member of the chat.
    token, _, chat = cred.partition(":")
    if not chat:
        return {"ok": False, "error": "conn:telegram must be '<bot_token>:<chat_id>'"}
    return await _post(
        f"https://api.telegram.org/bot{token}/sendMessage",
        json_body={"chat_id": chat, "text": text},
    )


async def _matrix(text: str, cred: str) -> dict:
    # cred: "<homeserver_base>|<room_id>|<access_token>" — room_id looks like
    # !abc:matrix.org, so '|' separates (the parts carry their own ':').
    hs, _, rest = cred.partition("|")
    room, _, tok = rest.partition("|")
    if not hs or not room or not tok:
        return {"ok": False, "error": "conn:matrix must be '<homeserver_base>|<room_id>|<access_token>'"}
    import time
    from urllib.parse import quote
    return await _post(
        f"{hs.rstrip('/')}/_matrix/client/v3/rooms/{quote(room, safe='')}/send/m.room.message/{int(time.time() * 1000)}",
        headers={"authorization": f"Bearer {tok}"},
        json_body={"msgtype": "m.text", "body": text},
    )


async def _teams(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: Power Automate Workflows webhook URL — Teams channel → ⋯ →
    # Workflows → "Post to a channel when a webhook request is received".
    # Office 365 connector webhooks (*.webhook.office.com) were retired
    # May-2026; the workflow trigger accepts the Adaptive Card envelope.
    if not cred.startswith("https://"):
        return {"ok": False, "error": "conn:teams must be a Power Automate webhook URL (*.api.powerplatform.com)"}
    return await _post(cred, json_body={
        "type": "message",
        "attachments": [{
            "contentType": "application/vnd.microsoft.card.adaptive",
            "contentUrl": None,
            "content": {
                "$schema": "http://adaptivecards.io/schemas/adaptive-card.json",
                "type": "AdaptiveCard", "version": "1.2",
                "body": [{"type": "TextBlock", "text": payload.get("text") or "", "wrap": True}],
            },
        }],
    })


async def _mattermost(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: full incoming-webhook URL — Mattermost → Integrations → Incoming
    # Webhooks (…/hooks/<id>). Payload 'username'/'icon_url' override sender.
    if not cred.startswith("https://"):
        return {"ok": False, "error": "conn:mattermost must be an https:// incoming-webhook URL"}
    body: dict[str, Any] = {"text": payload.get("text") or ""}
    for k in ("username", "icon_url"):
        if payload.get(k):
            body[k] = payload[k]
    return await _post(cred, json_body=body)


async def _zulip(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: "<base_url>|<bot_email>|<api_key>" — Zulip → Settings → Bots →
    # zuliprc (bot email + key). Payload 'to' = stream name, 'topic' = thread.
    base, _, rest = cred.partition("|")
    email, _, key = rest.partition("|")
    if not base or not email or not key:
        return {"ok": False, "error": "conn:zulip must be '<base_url>|<bot_email>|<api_key>'"}
    to = payload.get("to")
    if not to:
        return {"ok": False, "error": "zulip needs payload.to — the stream name"}
    return await _post(
        f"{base.rstrip('/')}/api/v1/messages",
        auth=(email, key),
        data={
            "type": "stream", "to": to,
            "topic": payload.get("topic") or "Lazynext",
            "content": payload.get("text") or "",
        },
    )


async def _viber(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: "<auth_token>" — partners.viber.com bot account token. Payload
    # 'broadcast_list' (≤300 subscribed user ids) → broadcast to all (needs
    # Viber approval); payload 'to' → send_message to one subscriber.
    sender = {"name": payload.get("sender") or "Lazynext"}
    bl = payload.get("broadcast_list")
    if bl:
        result = await _post(
            "https://chatapi.viber.com/pa/broadcast_message",
            headers={"x-viber-auth-token": cred},
            json_body={"broadcast_list": bl, "min_api_version": 7,
                       "sender": sender, "type": "text", "text": payload.get("text") or ""},
        )
    else:
        result = await _post(
            "https://chatapi.viber.com/pa/send_message",
            headers={"x-viber-auth-token": cred},
            json_body={"receiver": payload.get("to") or "", "min_api_version": 7,
                       "sender": sender, "type": "text", "text": payload.get("text") or "",
                       "tracking_data": "lazynext"},
        )
    # Viber's HTTP success is not its API verdict; only numeric status 0 succeeds.
    body = result.get("body")
    if result.get("ok") and (
        not isinstance(body, dict) or type(body.get("status")) is not int
        or body["status"] != 0
    ):
        detail = body if isinstance(body, dict) else {}
        result = {**result, "ok": False, "error": (
            f"Viber API error {detail.get('status', 'unknown')}: "
            f"{detail.get('status_message') or 'request rejected'}"
        )}
    return result


async def _line(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: "<channel_access_token>" — LINE Developers console → Messaging API
    # channel → issue a long-lived token. Broadcasts to every friend of the
    # Official Account.
    return await _post(
        "https://api.line.me/v2/bot/message/broadcast",
        headers={"authorization": f"Bearer {cred}"},
        json_body={"messages": [{"type": "text", "text": payload.get("text") or ""}]},
    )


# --- Dev publishing -------------------------------------------------------

async def _devto(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: "<api_key>" — dev.to → Settings → Extensions → DEV API Keys.
    # Payload 'title' overrides the default (first line); 'draft: true'
    # publishes silently for review instead of going live.
    text = payload.get("text") or ""
    return await _post(
        "https://dev.to/api/articles",
        headers={"api-key": cred},
        json_body={
            "article": {
                "title": payload.get("title") or text.split("\n")[0][:100],
                "body_markdown": text,
                "published": payload.get("draft") is not True,
                "tags": payload.get("tags") or ["webdev"],
            }
        },
    )


async def _hashnode(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: "<cred>:<publication_id>" — <cred> is either the HttpOnly
    # `hashnode-session` cookie value (free tier — drives the internal
    # REST API the web editor uses) or a Developer PAT (Pro-gated gql).
    token, _, pub = cred.partition(":")
    text = payload.get("text") or ""
    if not pub:
        return {"ok": False, "error": "conn:hashnode must be '<token>:<publication_id>'"}
    title = payload.get("title") or text.split("\n")[0][:100]
    headers = {
        "cookie": f"hashnode-session={token}",
        "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
    }
    created = await _post(
        "https://hashnode.com/api/drafts",
        headers=headers,
        json_body={"publicationId": pub},
    )
    body = created.get("body") if isinstance(created.get("body"), dict) else {}
    draft_id = body.get("draftId") or (body.get("draft") or {}).get("_id")
    if draft_id:
        saved = await _post(
            f"https://hashnode.com/api/drafts/{draft_id}",
            headers=headers,
            method="PUT",
            json_body={"title": title, "contentMarkdown": text},
        )
        if not saved.get("ok"):
            return saved
        published = await _post(
            f"https://hashnode.com/api/drafts/{draft_id}/publish",
            headers=headers,
            json_body={},
        )
        if published.get("ok"):
            pb = published.get("body") if isinstance(published.get("body"), dict) else {}
            post = pb.get("post") or {}
            return {**published, "body": {"post": {"id": post.get("id"), "url": post.get("url")}}}
        return published
    result = await _post(
        "https://gql-beta.hashnode.com/",
        headers={"authorization": f"Bearer {token}", "x-hashnode-client": "lazynext-os"},
        json_body={
            "query": "mutation($input: PublishPostInput!) { publishPost(input: $input) { post { id url } } }",
            "variables": {
                "input": {"title": title, "contentMarkdown": text, "publicationId": pub}
            },
        },
    )

    body = result.get("body")
    if isinstance(body, dict) and body.get("errors"):
        errors = body["errors"]
        messages = [str(e.get("message", "request rejected")) for e in errors if isinstance(e, dict)]
        return {**result, "ok": False, "error": "Hashnode API: " + ("; ".join(messages) or "request rejected")}
    return result


async def _medium(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: "<uid>|<sid>|<xsrf>|<cf_clearance>" — medium.com session cookies
    # ('|' because sid embeds a ':'; cf_clearance is required on POSTs).
    # The public API is dead; this drives the private web API:
    # POST /new-story creates a draft, POST /p/{id}/deltas writes title+body,
    # and the graphql SubmitPublishPostMutation publishes it. Verified live.
    import re as _re
    import random as _rnd
    text = payload.get("text") or ""
    parts = (cred.split("|") + ["", "", "", ""])[:4]
    uid, sid, xsrf, cfc = parts
    if not (uid and sid and xsrf):
        return {"ok": False, "error": "conn:medium must be '<uid>|<sid>|<xsrf>[|<cf_clearance>]' (session cookies)"}
    cookie = f"uid={uid}; sid={sid}; xsrf={xsrf}" + (f"; cf_clearance={cfc}" if cfc else "")
    ua = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
          "(KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36")
    hdr = {
        "user-agent": ua, "content-type": "application/json", "cookie": cookie,
        "origin": "https://medium.com", "referer": "https://medium.com/new-story",
        "x-xsrf-token": xsrf, "accept": "application/json",
    }

    def _medjson(resp):
        import json as _j
        raw = _re.sub(r"^\]\)\}while\(1\);</x>", "", resp.text)
        try:
            return _j.loads(raw)
        except Exception:
            return {}

    async with _async_client(timeout=20.0) as client:
        log_lock = _rnd.randint(1000, 9999)
        story = await client.post(
            f"https://medium.com/new-story?logLockId={log_lock}", headers=hdr,
            json={"deltas": [], "baseRev": -1, "coverless": True, "visibility": 0})
        sj = _medjson(story)
        post_id = ((sj.get("payload") or {}).get("value") or {}).get("id") or sj.get("id")
        if not post_id:
            return {"status": story.status_code, "ok": False,
                    "error": f"medium draft create failed ({story.status_code}): {story.text[:200]}"}
        title = payload.get("title") or text.split("\n")[0][:100]
        lines = [l for l in str(payload.get("content") or text).split("\n") if l.strip()]

        def rn():
            return "".join(_rnd.choice("abcdefghijklmnopqrstuvwxyz0123456789") for _ in range(4))

        ops = [{"type": 8, "index": 0, "section": {"name": rn(), "startIndex": 0}}]
        paras = [{"name": rn(), "ptype": 3, "text": title}] + [
            {"name": rn(), "ptype": 1, "text": l} for l in lines]
        for i, p in enumerate(paras):
            ops.append({"type": 1, "index": i,
                        "paragraph": {"name": p["name"], "type": p["ptype"], "text": "", "markups": []}})
        for i, p in enumerate(paras):
            ops.append({"type": 3, "index": i,
                        "paragraph": {"name": p["name"], "type": p["ptype"], "text": p["text"], "markups": []},
                        "verifySameName": True})
        dl = await client.post(
            f"https://medium.com/p/{post_id}/deltas?logLockId={log_lock}",
            headers=hdr, json={"id": post_id, "deltas": ops, "baseRev": -1})
        if dl.status_code >= 400:
            return {"status": dl.status_code, "ok": False, "body": _medjson(dl)}
        pub = await client.post(
            "https://medium.com/_/graphql", headers=hdr,
            json=[{"operationName": "SubmitPublishPostMutation",
                   "variables": {"input": {"postId": post_id}},
                   "query": "mutation SubmitPublishPostMutation($input: SetPostPublishedInput!) { setPostPublished(input: $input) { __typename } }"}])
    if pub.status_code >= 400:
        return {"status": pub.status_code, "ok": False, "body": _medjson(pub)}
    return {"ok": True, "status": 200,
            "body": {"postId": post_id, "url": f"https://medium.com/p/{post_id}"}}


async def _wordpress(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: "<site_base>|<username>|<app_password>" — '|' because site_base
    # carries its own ':' (https://…). App passwords: WP Admin → Users →
    # Profile → Application Passwords (needs WP ≥5.6).
    site, _, rest = cred.partition("|")
    user, _, app = rest.partition("|")
    text = payload.get("text") or ""
    if not site or not user or not app:
        return {"ok": False, "error": "conn:wordpress must be '<site_base>|<username>|<app_password>'"}
    return await _post(
        f"{site.rstrip('/')}/wp-json/wp/v2/posts",
        auth=(user, app),
        json_body={
            "title": payload.get("title") or text.split("\n")[0][:100],
            "content": text, "status": "publish",
        },
    )


async def _github(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: "<pat>" — posts a public gist; the same PAT powers repo ops.
    gh = {"authorization": f"Bearer {cred}", "accept": "application/vnd.github+json"}
    r = await _post(
        "https://api.github.com/gists",
        headers=gh,
        json_body={
            "public": True,
            "description": payload.get("title") or "Lazynext",
            "files": {"post.md": {"content": payload.get("text") or ""}},
        },
    )
    # PATs without the `gist` scope (repo-scoped tokens) fall back to
    # committing markdown to a public `lazynext-posts` repo on the token
    # owner's account — auto-created lazily on first publish.
    if r["ok"] or r["status"] not in (403, 404):
        return r
    return await _github_repo_post(payload, gh)


async def _github_repo_post(payload: dict, gh: dict) -> dict:
    import base64
    import time

    async with _async_client(timeout=20.0) as client:
        me = await client.get("https://api.github.com/user", headers=gh)
        if me.status_code != 200:
            return {"ok": False, "status": me.status_code,
                    "error": "no gist scope and /user lookup failed"}
        owner = me.json().get("login")
        repo = "lazynext-posts"
        path = f"posts/{int(time.time())}.md"
        url = f"https://api.github.com/repos/{owner}/{repo}/contents/{path}"
        body = {
            "message": payload.get("title") or "Lazynext post",
            "content": base64.b64encode((payload.get("text") or "").encode()).decode(),
        }
        r = await client.put(url, headers=gh, json=body)
        if r.status_code == 404:
            c = await client.post(
                "https://api.github.com/user/repos",
                headers=gh,
                json={"name": repo, "private": False, "auto_init": True,
                      "description": "Posts published by the Lazynext platform"},
            )
            if c.status_code in (201, 422):
                r = await client.put(url, headers=gh, json=body)
        try:
            b = r.json()
        except Exception:
            b = {"raw": r.text[:500]}
        return {"status": r.status_code, "ok": r.status_code < 400, "body": b,
                "fallback": "repo", "url": (b.get("content") or {}).get("html_url")}


async def _gitlab(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: "<pat>" (gitlab.com) or "<host>:<pat>" — PAT needs 'api' scope.
    first, _, maybe = cred.partition(":")
    host, tok = (first, maybe) if maybe else ("gitlab.com", first)
    text = payload.get("text") or ""
    return await _post(
        f"https://{host}/api/v4/snippets",
        headers={"private-token": tok},
        json_body={
            "title": payload.get("title") or "Lazynext post",
            "visibility": "public",
            "files": [{"file_path": "post.md", "content": text}],
        },
    )


async def _tumblr(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: "<access_token>:<blog_name>" — tumblr.com/oauth app → OAuth2
    # token; blog_name is the tumblog subdomain ('lazynext' →
    # lazynext.tumblr.com). Posts in NPF: a single text content block.
    token, _, blog = cred.partition(":")
    if not blog:
        return {"ok": False, "error": "conn:tumblr must be '<access_token>:<blog_name>'"}
    return await _post(
        f"https://api.tumblr.com/v2/blog/{blog}/posts",
        headers={"authorization": f"Bearer {token}"},
        json_body={"content": [{"type": "text", "text": payload.get("text") or ""}]},
    )


async def _ghost(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: "<site_base>|<key_id>:<secret_hex>" — Ghost Admin → Settings →
    # Integrations → custom integration (key shown as '<id>:<secret>'). We
    # mint a 5-min HS256 JWT (kid = key id, aud '/admin/'); '?source=html'
    # converts the html field into the post body.
    import base64
    import hashlib
    import hmac as _hmac
    import json as _json
    import time
    base, _, key = cred.partition("|")
    kid, _, secret = key.partition(":")
    if not base or not kid or not secret:
        return {"ok": False, "error": "conn:ghost must be '<site_base>|<key_id>:<secret_hex>'"}

    def _b64(b: bytes) -> str:
        return base64.urlsafe_b64encode(b).rstrip(b"=").decode()

    now = int(time.time())
    head = _b64(_json.dumps({"alg": "HS256", "typ": "JWT", "kid": kid}).encode())
    pay = _b64(_json.dumps({"iat": now, "exp": now + 300, "aud": "/admin/"}).encode())
    sig = _b64(_hmac.new(bytes.fromhex(secret), f"{head}.{pay}".encode(), hashlib.sha256).digest())
    text = payload.get("text") or ""
    return await _post(
        f"{base.rstrip('/')}/ghost/api/admin/posts/?source=html",
        headers={"authorization": f"Ghost {head}.{pay}.{sig}"},
        json_body={"posts": [{
            "title": payload.get("title") or text.split("\n")[0][:100],
            "html": text, "status": "published",
        }]},
    )


async def _beehiiv(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: "<api_key>:<publication_id>" — beehiiv → Settings → API ('pub_…'
    # id). Create-post is a Max/Enterprise endpoint; since Aug-2026 it must
    # carry status:'confirmed' to publish immediately.
    key, _, pub = cred.partition(":")
    if not pub:
        return {"ok": False, "error": "conn:beehiiv must be '<api_key>:<publication_id>'"}
    text = payload.get("text") or ""
    return await _post(
        f"https://api.beehiiv.com/v2/publications/{pub}/posts",
        headers={"authorization": f"Bearer {key}"},
        json_body={
            "title": payload.get("title") or text.split("\n")[0][:100],
            "status": "confirmed",
            "content": {"free_web": text},
        },
    )


# --- Bridges ----------------------------------------------------------------

async def _webhook(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: "<url>" or "<url>|<bearer>" — generic outbound bridge to
    # Zapier/Make/n8n/IFTTT/Pabbly, which fan out to every other network.
    url, _, bearer = cred.partition("|")
    if not url.startswith("https://"):
        return {"ok": False, "error": "conn:webhook must be an https:// url (|bearer optional)"}
    # Discord/Slack incoming webhooks reject the generic {text} envelope —
    # send their native field instead.
    if "discord.com/api/webhooks" in url or "discordapp.com/api/webhooks" in url:
        body: dict[str, Any] = {"content": payload.get("text") or ""}
    else:
        body = {
            "text": payload.get("text") or "",
            "source": "lazynext",
            "ts": int(__import__('time').time() * 1000),
        }
        if isinstance(payload.get("payload"), dict):
            body["payload"] = payload["payload"]
    return await _post(
        url,
        headers={"authorization": f"Bearer {bearer}"} if bearer else None,
        json_body=body,
    )


async def _ayrshare(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    if _DRY_SINK.get() is None and _paused_batch(payload.get("platforms")):
        return _paused_result()
    # cred: "<api_key>" — ayrshare.com dashboard → API Key. One call fans out
    # to every linked network — incl. TikTok, YouTube, Snapchat and GMB, which
    # have no sane direct posting API. Omit 'platforms' to post to all linked
    # networks ("all" is not a documented platform value).
    body: dict[str, Any] = {"post": payload.get("text") or ""}
    if payload.get("platforms"):
        body["platforms"] = payload["platforms"]
    media = payload.get("media_url") or payload.get("image_url")
    if media:
        body["mediaUrls"] = [media]
    if payload.get("title"):
        body["title"] = payload["title"]
    if payload.get("subreddit") or payload.get("to"):
        body["subreddit"] = payload.get("subreddit") or payload["to"]
    return await _post(
        "https://api.ayrshare.com/api/post",
        headers={"authorization": f"Bearer {cred}"},
        json_body=body,
    )


async def _postiz(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: "<api_key>|<integration_id>[|<base_url>]" — Postiz → Settings →
    # Public API key; integration (= channel) ids from GET …/public/v1/
    # integrations. base_url defaults to cloud; self-hosted is '<domain>/api'.
    # The auth header takes the raw key — no Bearer prefix.
    key, _, rest = cred.partition("|")
    integ, _, base = rest.partition("|")
    if not integ:
        return {"ok": False, "error": "conn:postiz must be '<api_key>|<integration_id>[|<base_url>]"}
    base = (base or "https://api.postiz.com").rstrip("/")
    text = payload.get("text") or ""
    # Every platform validates a settings.__type — resolve each integration's
    # provider so a bare text post passes schema checks where possible. integ
    # may be one id, a comma list, or '*' (fan-out to every enabled channel).
    by_id = {}
    all_ids = []
    async with _async_client(timeout=15.0) as client:
        il = await client.get(f"{base}/public/v1/integrations",
                              headers={"authorization": key})
    if il.status_code < 400:
        data = il.json()
        for i in data if isinstance(data, list) else data.get("integrations", []):
            iid = str(i.get("id"))
            by_id[iid] = i.get("identifier") or i.get("provider") or ""
            if not i.get("disabled"):
                all_ids.append(iid)
    targets = all_ids if integ == "*" else [s.strip() for s in integ.split(",") if s.strip()]
    if not targets:
        return {"ok": False, "error": "conn:postiz resolved zero target integrations"}
    if _DRY_SINK.get() is None and _paused_batch([by_id.get(iid) for iid in targets]):
        return _paused_result()
    import datetime as _dt
    return await _post(
        f"{base}/public/v1/posts",
        headers={"authorization": key},
        json_body={
            "type": "now",
            "date": _dt.datetime.now(_dt.timezone.utc).isoformat(),
            "shortLink": False, "tags": [],
            "posts": [{
                "integration": {"id": iid},
                "value": [{"content": text, "image": []}],
                "settings": payload.get("settings") or (
                    {
                        "__type": by_id.get(iid, ""),
                        # Whop requires company+experience — Lazynext
                        # community forum (ops/postiz/CHANNELS.md).
                        **({"company": "biz_8CFM24RGaG1WsO",
                            "experience": "exp_rQ6uPLpXZJICPE"}
                           if by_id.get(iid) == "whop" else {}),
                    }),
            } for iid in targets],
        },
    )


async def _buffer(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: "<api_key>:<channel_id>" — buffer.com → Settings → API key; the
    # channel id is in the channel's dashboard URL. GraphQL createPost lands
    # in the channel queue; payload 'share_now': true publishes immediately.
    key, _, chan = cred.partition(":")
    if not chan:
        return {"ok": False, "error": "conn:buffer must be '<api_key>:<channel_id>'"}
    return await _post(
        "https://api.buffer.com",
        headers={"authorization": f"Bearer {key}"},
        json_body={
            "query": "mutation($input: CreatePostInput!) { createPost(input: $input) { ... on PostActionSuccess { post { id } } ... on MutationError { message } } }",
            "variables": {
                "input": {
                    "text": payload.get("text") or "",
                    "channelId": chan,
                    "schedulingType": "automatic",
                    "mode": "shareNow" if payload.get("share_now") else "addToQueue",
                }
            },
        },
    )


async def _letmepost(payload: dict, cred: str) -> dict:
    if isinstance(payload, str):
        payload = {"text": payload}
    # cred: "<api_key>|<account_ids_csv>[|<base_url>]" — letmepost.dev API
    # key; account ids from GET /v1/accounts. Base defaults to the hosted
    # API; self-hosted image takes '<domain>'. Their reviewed app-of-record
    # posts to X/Bluesky/Pinterest/Facebook/Instagram/Threads/LinkedIn/TikTok
    # — no per-platform developer approval needed on our side.
    key, _, rest = cred.partition("|")
    accts, _, base = rest.partition("|")
    if not accts:
        return {"ok": False, "error": "conn:letmepost must be '<api_key>|<account_ids>[|<base_url>]"}
    base = (base or "https://api.letmepost.dev").rstrip("/")
    text = payload.get("text") or ""
    if not text:
        return {"ok": False, "error": "text required"}
    return await _post(
        f"{base}/v1/posts",
        headers={"authorization": f"Bearer {key}"},
        json_body={
            "text": text,
            "targets": [{"accountId": a.strip()} for a in accts.split(",") if a.strip()],
            **({"media": [{"kind": str(payload.get("media_kind") or "image"), "url": str(payload["media_url"])}]} if payload.get("media_url") else {}),
        },
    )


# --- Sales CRM ------------------------------------------------------------

# --- Commerce -------------------------------------------------------------

# --- Phone / SMS ----------------------------------------------------------

async def _twilio(payload: dict, cred: str) -> dict:
    # cred format: "<account_sid>:<auth_token>:<from_number>"
    sid, token, frm = (cred.split(":", 2) + [""])[:3]
    return await _post(
        f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json",
        auth=(sid, token),
        data={"To": payload.get("to", ""), "From": frm, "Body": payload.get("text", "")},
    )


async def _whatsapp(payload: dict, cred: str) -> dict:
    # cred format: "<access_token>:<phone_number_id>"
    token, _, pid = cred.partition(":")
    return await _post(
        f"https://graph.facebook.com/v25.0/{pid}/messages",
        headers={"authorization": f"Bearer {token}"},
        json_body={
            "messaging_product": "whatsapp",
            "to": payload.get("to", ""),
            "type": "text",
            "text": {"body": payload.get("text", "")},
        },
    )


# --- Support tickets ------------------------------------------------------

# --- Email marketing ------------------------------------------------------

async def _youtube(payload: dict, cred: str) -> dict:
    # cred: "<access_token>" — resumable video upload; YouTube has no
    # text/community-post API. payload.media_url is fetched and streamed.
    media = str(payload.get("media_url") or "")
    if not media:
        return {"ok": False, "error": "youtube requires media_url — no text/community posts via API"}
    token = cred.split(":", 1)[0]
    async with _async_client(timeout=60.0) as client:
        init = await client.post(
            "https://upload.youtube.com/upload/youtube/v3/videos?part=snippet,status&uploadType=resumable",
            headers={"authorization": f"Bearer {token}"},
            json={
                "snippet": {"title": str(payload.get("text") or "Lazynext")[:100],
                            "description": str(payload.get("body") or payload.get("text") or "")},
                "status": {"privacyStatus": str(payload.get("privacy") or "public")},
            },
        )
        loc = init.headers.get("location")
        if init.status_code >= 400 or not loc:
            return {"ok": False, "status": init.status_code, "error": f"upload init failed: {init.text[:200]}"}
        vid = await client.get(media)
        if vid.status_code >= 400:
            return {"ok": False, "status": 400, "error": f"media_url not fetchable ({vid.status_code})"}
        up = await client.put(loc, content=vid.content,
                              headers={"content-type": vid.headers.get("content-type", "video/mp4")})
        return {"status": up.status_code, "ok": up.status_code < 400,
                "body": up.json() if up.content else {}}


async def _tiktok(payload: dict, cred: str) -> dict:
    # cred: "<access_token>" — PULL_FROM_URL: TikTok fetches the video itself;
    # the video_url domain/prefix must be verified in the dev app (else
    # url_ownership_unverified). privacy_level is required for direct post —
    # unaudited apps may only post SELF_ONLY.
    media = str(payload.get("media_url") or "")
    if not media:
        return {"ok": False, "error": "tiktok requires media_url (video) — no text posts via API"}
    return await _post(
        "https://open.tiktokapis.com/v2/post/publish/video/init/",
        headers={"authorization": f"Bearer {cred.split(':', 1)[0]}"},
        json_body={
            "post_info": {
                "title": str(payload.get("text") or "Lazynext")[:150],
                "privacy_level": str(payload.get("privacy") or "SELF_ONLY"),
            },
            "source_info": {"source": "PULL_FROM_URL", "video_url": media},
        },
    )


async def _gmb(text: str, cred: str) -> dict:
    # cred: "<access_token>:<accounts/{a}/locations/{l}>" — Google Business
    # Profile local post.
    token, _, loc = cred.partition(":")
    if not loc:
        return {"ok": False, "error": "conn:gmb must be '<access_token>:<accounts/{a}/locations/{l}>'"}
    return await _post(
        f"https://mybusiness.googleapis.com/v4/{loc}/localPosts",
        headers={"authorization": f"Bearer {token}"},
        json_body={
            "languageCode": "en", "summary": text, "topicType": "STANDARD",
            "callToAction": {"actionType": "LEARN_MORE", "url": "https://lazynext.com"},
        },
    )


async def _lemmy(payload: dict, cred: str) -> dict:
    # cred: "<instance_base>|<username>|<password>" — login per call;
    # payload.to = community_id, payload.body = post body.
    inst, _, rest = cred.partition("|")
    user, _, pw = rest.partition("|")
    text = str(payload.get("text") or "")
    if not inst or not user or not pw:
        return {"ok": False, "error": "conn:lemmy must be '<instance_base>|<username>|<password>'"}
    base = inst.rstrip("/")
    login = await _post(f"{base}/api/v3/user/login",
                        json_body={"username_or_email": user, "password": pw})
    jwt = (login.get("body") or {}).get("jwt")
    if not jwt:
        return {"ok": False, "status": login.get("status"), "error": "lemmy login failed"}
    return await _post(
        f"{base}/api/v3/post",
        headers={"authorization": f"Bearer {jwt}"},
        json_body={"name": text[:200], "body": str(payload.get("body") or text),
                   "community_id": int(payload.get("to") or 0) or None, "auth": jwt},
    )


async def _listmonk(payload: dict, cred: str) -> dict:
    # cred: "<base_url>|<user>|<pass>|<list_id>" — creates a draft campaign.
    bs, _, rest = cred.partition("|")
    user, _, rest2 = rest.partition("|")
    pw, _, lst = rest2.partition("|")
    text = str(payload.get("text") or "")
    if not bs or not lst:
        return {"ok": False, "error": "conn:listmonk must be '<base_url>|<user>|<pass>|<list_id>'"}
    return await _post(
        f"{bs.rstrip('/')}/api/campaigns",
        auth=(user, pw),
        json_body={
            "name": text[:80], "subject": str(payload.get("subject") or text[:80]),
            "lists": [int(lst)], "type": "regular", "content_type": "html",
            "body": str(payload.get("body") or text), "send_later": False,
        },
    )


async def _snapchat(payload: dict, cred: str) -> dict:
    """Use only an explicitly supplied, previously uploaded Story media ID."""
    import re

    token, _, profile = cred.partition(":")
    media = str(payload.get("media_id") or "") if isinstance(payload, dict) else ""
    uuid = re.compile(r"[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}", re.I)
    if not token or not uuid.fullmatch(profile) or not uuid.fullmatch(media):
        return {"ok": False, "error": "Snapchat requires a Public Profile grant, profile ID and uploaded media_id"}
    result = await _post(
        f"https://businessapi.snapchat.com/v1/public_profiles/{profile}/stories",
        headers={"authorization": f"Bearer {token}"},
        json_body={"media_id": media},
    )
    body = result.get("body") or {}
    if not result.get("ok") or not isinstance(body, dict) or body.get("request_status") != "SUCCESS":
        return {"ok": False, "status": result.get("status"), "error": "Snapchat did not accept the Story"}
    return result


async def _nostr(text: str, cred: str) -> dict:
    # cred: "<64-hex privkey>" or "<privkey>|<wss://relay1,wss://relay2>" —
    # NIP-01 signed note over relay websockets (mirrors nostrPublish in
    # worker/src/services.ts). BIP340 schnorr implemented inline — no
    # secp256k1 dep in the venv.
    import asyncio
    import hashlib
    import json
    import re
    import time

    key, _, relay_list = cred.partition("|")
    relays = [r.strip() for r in (relay_list or "wss://relay.damus.io,wss://nos.lol").split(",")
              if r.strip().startswith("wss://")]
    if not re.fullmatch(r"[0-9a-fA-F]{64}", key or ""):
        return {"ok": False, "error": "conn:nostr must be '<64-char hex privkey>[|wss://relay1,wss://relay2]'"}

    if not relays:
        return {"ok": False, "error": "No secure Nostr relay configured"}
    event = {"created_at": int(time.time()), "kind": 1, "tags": [], "content": text}

    def event_frame(note: dict) -> str:
        return json.dumps(["EVENT", note], separators=(",", ":"))

    # Render the unsigned wire shape before any key operations or socket opens.
    sink = _DRY_SINK.get()
    if sink is not None:
        body = event_frame({"pubkey": "«redacted»", **event, "id": "«unsigned»", "sig": "«unsigned»"})
        for relay in relays:
            sink.append({
                "step": len(sink) + 1, "method": "EVENT", "headers": {},
                "url": "wss://«redacted»" if relay_list else relay, "body": body,
            })
        return {"ok": True, "status": 200}

    # --- BIP340 schnorr (reference impl, secp256k1) ---
    P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F
    N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
    Gx, Gy = 0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798, \
             0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8

    def _pt_add(p1, p2):
        if p1 is None:
            return p2
        if p2 is None:
            return p1
        x1, y1 = p1
        x2, y2 = p2
        if x1 == x2 and y1 != y2:
            return None
        if x1 == x2:
            m = (3 * x1 * x1) * pow(2 * y1, P - 2, P)
        else:
            m = (y2 - y1) * pow(x2 - x1, P - 2, P)
        m %= P
        x3 = (m * m - x1 - x2) % P
        return x3, (m * (x1 - x3) - y1) % P

    def _pt_mul(k, pt):
        r = None
        while k:
            if k & 1:
                r = _pt_add(r, pt)
            pt = _pt_add(pt, pt)
            k >>= 1
        return r

    def _tag(tag: str, *msgs: bytes) -> bytes:
        t = hashlib.sha256(tag.encode()).digest()
        return hashlib.sha256(t + t + b"".join(msgs)).digest()

    d = int(key, 16)
    if not 1 <= d < N:
        return {"ok": False, "error": "conn:nostr privkey out of secp256k1 range"}
    Px, Py = _pt_mul(d, (Gx, Gy))
    if Py % 2 == 1:
        d = N - d
    pk = Px.to_bytes(32, "big")
    pubkey = pk.hex()

    ev = {"pubkey": pubkey, **event}
    ser = json.dumps(
        [0, ev["pubkey"], ev["created_at"], ev["kind"], ev["tags"], ev["content"]],
        separators=(",", ":"), ensure_ascii=False,
    )
    eid = hashlib.sha256(ser.encode()).hexdigest()
    ev["id"] = eid

    # BIP340 sign with aux=0 (deterministic nonce — valid per the spec's
    # optional auxrand; RFC6979-style determinism is fine for broadcast notes)
    msg = bytes.fromhex(eid)
    k0 = int.from_bytes(_tag("BIP0340/nonce", d.to_bytes(32, "big"), pk, msg), "big") % N
    Rx, Ry = _pt_mul(k0, (Gx, Gy))
    k = N - k0 if Ry % 2 == 1 else k0
    e = int.from_bytes(_tag("BIP0340/challenge", Rx.to_bytes(32, "big"), pk, msg), "big") % N
    ev["sig"] = (Rx.to_bytes(32, "big") + ((k + e * d) % N).to_bytes(32, "big")).hex()

    import websockets
    errs: list = []
    for url in relays:
        try:
            async def _go():
                async with websockets.connect(url, open_timeout=8, close_timeout=2) as ws:
                    await ws.send(event_frame(ev))
                    async for frame in ws:
                        try:
                            m = json.loads(frame)
                        except Exception:
                            continue
                        if m[0] == "OK" and m[1] == eid:
                            return bool(m[2])
                        if m[0] == "NOTICE":
                            errs.append(f"{url}: {str(m[1])[:100]}")
            accepted = await asyncio.wait_for(_go(), timeout=10)
            if accepted:
                return {"ok": True, "status": 200, "body": {"id": eid, "relay": url}}
            errs.append(f"{url}: no OK")
        except Exception as exc:
            errs.append(f"{url}: {str(exc)[:80]}")
    return {"ok": False, "status": 502, "error": f"nostr relays rejected: {'; '.join(errs)}"}


async def _brevo(payload: dict, cred: str) -> dict:
    # cred format: "<sender_email>:<api_key>" — a bare key falls back to
    # support@lazynext.com as the verified sender. Key from brevo.com →
    # SMTP & API → API Keys (free tier: 300 emails/day).
    i = cred.rfind(":")
    maybe_from = cred[:i] if i > 0 else ""
    if "@" in maybe_from:
        frm, key = maybe_from, cred[i + 1:]
    else:
        frm, key = "support@lazynext.com", cred
    to = payload.get("to") or payload.get("email") or ""
    return await _post(
        "https://api.brevo.com/v3/smtp/email",
        headers={"api-key": key},
        json_body={
            "sender": {"email": frm, "name": "Lazynext"},
            "to": [{"email": to}],
            "subject": payload.get("subject", "Lazynext"),
            "htmlContent": payload.get("html", payload.get("text", "")),
        },
    )


# --- Scheduling & signing -------------------------------------------------

async def _signwell(payload: dict, cred: str) -> dict:
    # cred: bare SignWell API key (signwell.com/app → Settings → API). The free
    # plan includes a legal production API — 25 docs/month free. Prefix "test:"
    # for unlimited test-mode sends (not legally binding, no quota used).
    test = cred.startswith("test:")
    key = cred[5:] if test else cred
    template_id = payload.get("template_id")
    if not template_id or not (payload.get("signer_email") or payload.get("email")):
        return {"ok": False, "error": "template_id and signer_email required"}
    headers = {"X-Api-Key": key}
    # Recipients must carry the placeholder_name of a template placeholder —
    # fetch the template and map the signer to its first placeholder unless an
    # explicit placeholder_name was provided.
    placeholder = payload.get("placeholder_name")
    if not placeholder:
        # `_async_client` (not a bare httpx client): this is a dispatch-path
        # request, so it must resolve to the recording transport during a dry
        # run. It previously bypassed the capture, which would have made any
        # future signwell preview open a real socket to signwell.
        async with _async_client(timeout=15.0) as client:
            t = await client.get(
                f"https://www.signwell.com/api/v1/document_templates/{template_id}/",
                headers=headers,
            )
        if t.status_code == 200:
            phs = t.json().get("placeholders") or []
            placeholder = phs[0].get("name") if phs else None
    return await _post(
        "https://www.signwell.com/api/v1/document_templates/documents/",
        headers=headers,
        json_body={
            "test_mode": test or bool(payload.get("test_mode")),
            "template_id": template_id,
            **({"subject": payload["subject"]} if payload.get("subject") else {}),
            "recipients": [{
                "id": str(payload.get("recipient_id", "1")),
                **({"placeholder_name": placeholder} if placeholder else {}),
                "name": payload.get("signer_name", payload.get("name", "")),
                "email": payload.get("signer_email", payload.get("email", "")),
            }],
        },
    )


_DISPATCH = {
    "x": _x, "linkedin": _linkedin, "meta": _meta,
    "facebook": _facebook, "instagram": _instagram, "threads": _threads,
    "bluesky": _bluesky, "mastodon": _mastodon, "reddit": _reddit,
    "pinterest": _pinterest, "vk": _vk,
    "youtube": _youtube, "tiktok": _tiktok, "gmb": _gmb, "snapchat": _snapchat,
    "discord": _discord, "slack": _slack, "telegram": _telegram,
    "matrix": _matrix, "teams": _teams, "mattermost": _mattermost,
    "zulip": _zulip, "viber": _viber, "line": _line,
    "devto": _devto, "hashnode": _hashnode, "medium": _medium,
    "wordpress": _wordpress, "github": _github, "gitlab": _gitlab,
    "tumblr": _tumblr, "ghost": _ghost, "beehiiv": _beehiiv,
    "lemmy": _lemmy, "listmonk": _listmonk, "nostr": _nostr,
    "webhook": _webhook, "ayrshare": _ayrshare, "postiz": _postiz,
    "buffer": _buffer, "letmepost": _letmepost,
    "twilio": _twilio, "whatsapp": _whatsapp,
    "brevo": _brevo,
    "signwell": _signwell,
    }


# --- Dry-run redaction ------------------------------------------------------
# `api-key` is Brevo's own header name (documented casing, no `x-` prefix). It
# belongs in the named pass so a brevo preview redacts it regardless of how long
# the key is — the literal pass only scrubs components ≥8 characters.
_SECRET_HEADERS = frozenset({
    "authorization", "cookie", "proxy-authorization", "x-api-key", "x-auth-key", "api-key",
})
_SECRET_KEYS = frozenset({
    "access_token", "refresh_token", "password", "passwd", "pass", "secret",
    "client_secret", "api_key", "app_password", "privkey", "token", "key",
    "auth", "jwt", "accessjwt", "refreshjwt", "reddit_session",
})


def _scrub_calls(calls: list[dict[str, Any]], secrets: list[str]) -> list[dict[str, Any]]:
    """Redact credential material from captured requests.

    Two passes, because a credential reaches a request two ways: a named
    header/key (wholesale redaction, keeping only the auth scheme) and a literal
    value embedded in a URL or form body (the webhook connectors use the whole
    URL as the credential). The literal pass covers every component of the
    caller's credential plus the Ayrshare fan-out key, since both are resolved
    inside the dispatch.
    """
    import json as _json
    import re

    literals: set[str] = set()
    for s in secrets:
        if not s:
            continue
        if len(s) >= 8:
            literals.add(s)
        for part in re.split(r"[:|,\s]+", s):
            if len(part) >= 8:
                literals.add(part)

    def scrub_text(value: str) -> str:
        out = value
        for lit in literals:
            out = out.replace(lit, "«redacted»")
        return re.sub(
            r"([?&](?:access_token|token|key|api_key|secret|password)=)[^&#]*",
            r"\1«redacted»", out, flags=re.I,
        )

    def scrub_json(raw: str) -> str:
        try:
            parsed = _json.loads(raw)
        except Exception:
            return raw

        def walk(value: Any) -> Any:
            if isinstance(value, list):
                return [walk(v) for v in value]
            if isinstance(value, dict):
                return {
                    k: ("«redacted»" if str(k).lower() in _SECRET_KEYS else walk(v))
                    for k, v in value.items()
                }
            return value

        return _json.dumps(walk(parsed))

    scrubbed: list[dict[str, Any]] = []
    for call in calls:
        headers: dict[str, str] = {}
        for k, v in call["headers"].items():
            if k not in _SECRET_HEADERS:
                headers[k] = scrub_text(v)
                continue
            # Keep the scheme ("Bearer", "Basic") — it is not a secret and it
            # tells a reviewer which auth path the preview used.
            prefix, _, _value = v.partition(" ")
            scheme = prefix if k == "authorization" and prefix.lower() in {"bearer", "oauth", "basic", "ghost"} else ""
            headers[k] = f"{scheme} «redacted»" if scheme else "«redacted»"
        body = call.get("body")
        if body is not None:
            body = scrub_text(body)
            if body.lstrip().startswith(("{", "[")):
                body = scrub_json(body)
        scrubbed.append({**call, "url": scrub_text(call["url"]), "headers": headers, "body": body})
    return scrubbed


async def _invoke(
    connector_id: str, payload: dict[str, Any] | str, fn: Any, cred: str,
) -> dict[str, Any]:
    """The dispatch itself — the part that talks to a provider.

    Split out of `call_connector` so a dry run can execute exactly this (with
    the recording transport installed) while skipping the breaker and decision
    gates. Both paths therefore share one implementation; a preview cannot
    render something the real path would not send.
    """
    if _DRY_SINK.get() is None and _chat_paused(connector_id, cred):
        return _paused_result()
    payload = _as_dispatch_arg(fn, payload)
    if cred == "ayrshare":
        # Routed through the approved Ayrshare app — used for networks whose
        # native app review is blocked (reddit karma-gate, pinterest trial
        # read-only, gmb quota=0).
        key = await _credential("ayrshare")
        if not key:
            return {"ok": False, "error": "conn:ayrshare not set — required for ayrshare-routed connectors"}
        if isinstance(payload, str):
            payload = {"text": payload}
        payload = {**payload, "platforms": [connector_id]}
        if connector_id == "reddit":
            payload.setdefault("title", (payload.get("text") or "").split("\n")[0][:120])
            payload.setdefault("subreddit", payload.get("to") or "u_lazynext")
        if connector_id == "pinterest" and not (payload.get("media_url") or payload.get("image_url")):
            return {"ok": False, "error": "pinterest requires media_url/image_url"}
        try:
            result = await _ayrshare(payload, key)
            logger.info("connector_called", id=connector_id, ok=result.get("ok"), via="ayrshare")
            return result
        except Exception as e:
            logger.error("connector_call_failed", id=connector_id, error=str(e))
            return {"ok": False, "error": str(e)}
    try:
        result = await fn(payload, cred)
        logger.info("connector_called", id=connector_id, ok=result.get("ok"))
        return result
    except Exception as e:
        logger.error("connector_call_failed", id=connector_id, error=str(e))
        return {"ok": False, "error": str(e)}


async def call_connector(
    connector_id: str, payload: dict[str, Any] | str, *, dry_run: bool = False,
) -> dict[str, Any]:
    """Invoke a situational connector. Returns the service's response, or a
    structured error if the connector is unknown or has no credential set.

    With `dry_run=True` it returns a PREVIEW instead: the exact requests the
    dispatch would send (method, url, headers, body), with credentials
    redacted, and no provider call at all. See `_dry_run_connector`.

    Gate reasoning for dry run: the breaker and the decision gate are skipped
    deliberately. A preview has no external effect, and the case it is most
    useful for is reviewing an action that is currently blocked — gating the
    preview would make it useless exactly then. It also is not free to "just
    check": `check_decision` writes a visible `decision_gate` row when it
    blocks, which would claim a blocked dispatch that never happened. The skip
    is recorded in the returned report (`gate: skipped_dry_run`). Real sends
    are untouched.
    """
    fn = _DISPATCH.get(connector_id)
    if not fn:
        return {"ok": False, "error": f"unknown connector '{connector_id}'"}
    if not isinstance(dry_run, bool):
        return {"ok": False, "error": "dry_run must be a boolean"}
    if dry_run:
        return await _dry_run_connector(connector_id, payload, fn)
    # Apply the sending pause before reading credentials or charging capacity.
    if _chat_paused(connector_id) or (
        connector_id == "ayrshare" and _paused_batch(payload.get("platforms") if isinstance(payload, dict) else None)
    ):
        return _paused_result()
    cred = await _credential(connector_id)
    if cred and _chat_paused(connector_id, cred):
        return _paused_result()
    if not cred:
        return {"ok": False, "error": f"'{connector_id}' not connected — set it in Settings → Connector library"}
    # --- Daily cap (capacity, mirrors worker/src/services.ts) ---------------
    # The provider's own published ceiling, checked before the breaker and the
    # decision gate: a send we are not allowed to make today must not consult
    # (or trip) governance controls that exist for policy reasons, and the
    # refusal is not a policy verdict. Fail-open on KV failure — read the module
    # docstring for why a capacity limit differs from the breaker.
    #
    # No audit row here: the fleet dispatch path writes none at all (its only
    # trail is the per-connector `episodic_events` row the Worker records when it
    # is the caller). The refusal is returned to the caller, which surfaces it in
    # the task result — that is the whole record on this path, and saying
    # otherwise would overstate it.
    cap = await consume_connector_daily_cap(connector_id)
    if not cap.get("allow"):
        return {
            "ok": False,
            "error": cap.get("error"),
            "rate_limited": True,
            "per_day": cap.get("per_day"),
            "used": cap.get("used"),
            "resets_at": cap_resets_at(),
        }
    # --- Outbound breaker gate (mirrors worker/src/breakers.ts) -------------
    # After credential resolution so unconnected connectors fail identically;
    # before BOTH dispatch paths (the ayrshare early-return and the generic
    # fn call). Default posture is observe — logs `outbound_breaker_observe`
    # with the would-be reason and keeps posting. Enforcement arms with
    # CONN_BREAKER_MODE=active (see the Governance layer note in AGENTS.md).
    gate = await check_outbound(connector_id)
    if not gate["allow"]:
        return {"ok": False, "error": f"blocked by outbound breaker: {gate['reason'] or 'tripped'}", "breaker": True}
    # --- Decision gate (mirrors worker/src/decisions.ts) --------------------
    # Same seam as the breaker: after credential resolution, before BOTH
    # dispatch paths (the ayrshare early-return and the generic fn call).
    # Unlike the breaker there is no separate observe mode here: this IS real
    # posting, so the gate enforces whenever `config:decision_enforce` covers
    # the action. Infrastructure read failures fail soft (allow) — only a
    # readable scope with no approved package blocks.
    decision = await check_decision(connector_id)
    if not decision["allow"]:
        reason = decision.get("reason") or "missing approval"
        return {"ok": False, "error": f"blocked by decision gate — missing approval: {reason}", "gate": True}
    # --- Copy quality gate (mirrors worker/src/copygate.ts) -----------------
    # Same seam as the two gates above: after credential resolution, before
    # `_invoke` — and therefore before BOTH dispatch paths (the ayrshare
    # early-return and the generic fn call). Block findings are unsupported
    # conformance/certification claims (a regulatory risk when the copy implies
    # a site is compliant), so they prevent the send. Warn findings are style
    # tells: they ride along in the result and are logged, never blocking.
    # A payload with no prose (`extract_copy_text` → "") is not gated, and a
    # dry run returned above, so a preview still renders for blocked copy.
    copy_findings = []
    if connector_id in COPY_CONNECTORS:
        copy_findings = scan_copy(extract_copy_text(payload))
        blocked = blocking_findings(copy_findings)
        if blocked:
            return {
                "ok": False,
                "error": f"blocked by copy quality gate — {format_copy_feedback(blocked)}",
                "copy_gate": True,
                "findings": findings_to_dicts(blocked),
            }
    result = await _invoke(connector_id, payload, fn, cred)
    warnings = warning_findings(copy_findings)
    if warnings and isinstance(result, dict):
        result["copy_warnings"] = findings_to_dicts(warnings)
        logger.warning(
            "copy_quality_warn",
            connector=connector_id,
            rules=[f.rule_id for f in warnings],
        )
    return result


async def _dry_run_connector(
    connector_id: str, payload: dict[str, Any] | str, fn: Any,
) -> dict[str, Any]:
    """Render what a dispatch would send, without sending it."""
    base: dict[str, Any] = {
        "dry_run": True,
        "connector": connector_id,
        "supported": False,
        "calls": [],
        "preview_ok": False,
        "warnings": [],
        "gate": "skipped_dry_run",
    }
    cap = capability_of(connector_id)
    # Declared ceiling + the live counter, in one object — read, never consumed,
    # because a preview has no external effect and must not spend capacity.
    cap_state = await peek_connector_daily_cap(connector_id)
    base["rate_limit"] = {
        **(cap.get("rate_limit") if cap else {"per_day": None, "enforced": False}),
        "used": cap_state["used"],
        "remaining": cap_state["remaining"],
        "day": cap_state["day"],
        **({"degraded": True} if cap_state.get("degraded") else {}),
    }
    if cap is None:
        return {**base, "error": f"unknown connector '{connector_id}'"}
    if not cap.get("supports_dry_run"):
        return {**base, "error": cap.get("dry_run_note") or f"'{connector_id}' has no dry-run preview"}
    cred = await _credential(connector_id)
    if not cred:
        # The connector TYPE supports a preview (it is capturable); this call
        # could not render one because there is nothing to render against.
        return {
            **base,
            "supported": True,
            "error": f"'{connector_id}' not connected — set it in Settings → Connector library",
        }

    sink: list[dict[str, Any]] = []
    token = _DRY_SINK.set(sink)
    try:
        result = await _invoke(connector_id, payload, fn, cred)
    finally:
        _DRY_SINK.reset(token)

    warnings: list[str] = []
    if connector_id == "nostr":
        warnings.append("Unsigned event preview. No signing or relay connection occurs.")
    if connector_id == "signwell":
        warnings.append("Template preview uses a sample signer unless you provide placeholder_name.")
    if connector_id == "postiz":
        warnings.append("Offline preview uses a sample integration. Actual targets are unverified.")
    if not sink:
        warnings.append("no HTTP request was rendered — treat this preview as incomplete")
    return {
        **base,
        "supported": True,
        "calls": _scrub_calls(sink, [cred, await _credential("ayrshare") or ""]),
        "preview_ok": bool(result.get("ok")),
        **({"error": result["error"]} if result.get("error") else {}),
        "warnings": warnings,
    }


async def connector_status() -> dict[str, bool]:
    """Map connector_id → connected? (for agent awareness / dashboards)."""
    out: dict[str, bool] = {}
    for cid in _DISPATCH:
        out[cid] = bool(await _credential(cid))
    return out


async def connector_capabilities() -> dict[str, dict[str, Any]]:
    """Capability table with `configured` derived from live credential presence.

    The fleet-side counterpart of `GET /api/v1/connectors`'s `capabilities`
    map. Never hardcodes configuration — an unset connector reports False the
    moment its credential is removed, which is the only way this stays honest.
    """
    from core.tools.connector_capabilities import capability_report

    status = await connector_status()
    return capability_report(lambda cid: bool(status.get(cid)))


async def request_native_signature(
    signer_email: str,
    title: str,
    doc_text: str | None = None,
    doc_url: str | None = None,
    signer_name: str | None = None,
    requester_email: str | None = None,
) -> dict[str, Any]:
    """Send a document for e-signature via the native Cloudflare flow
    (worker sign.ts — SignWell replacement). Snapshots the doc into KV,
    emails the signer a token-gated link, and freezes a certificate on
    completion. Exactly one of doc_text/doc_url required. Uses the public
    API surface — LAZYNEXT_API_KEY (write scope) is the credential.
    """
    import os
    s = get_settings()
    if not doc_text and not doc_url:
        return {"ok": False, "error": "doc_text or doc_url required"}
    body: dict[str, Any] = {"signer_email": signer_email, "title": title}
    if doc_text:
        body["doc_text"] = doc_text
    if doc_url:
        body["doc_url"] = doc_url
    if signer_name:
        body["signer_name"] = signer_name
    if requester_email:
        body["requester_email"] = requester_email
    # Internal bearer door first (fleet pattern — same as /social/schedule);
    # the public lzk surface is the fallback for caller contexts without it.
    attempts: list[tuple[str, str]] = []
    if s.cloudflare_api_url and s.cloudflare_api_token:
        attempts.append((f"{s.cloudflare_api_url.rstrip('/')}/sign/request", s.cloudflare_api_token))
    lzk = os.environ.get("LAZYNEXT_API_KEY", "")
    if lzk:
        attempts.append(("https://ai-company.lazynext.com/api/v1/sign/requests", lzk))
    if not attempts:
        return {"ok": False, "error": "CLOUDFLARE_API_URL/TOKEN or LAZYNEXT_API_KEY required"}
    last_err = ""
    for endpoint, token in attempts:
        try:
            async with httpx.AsyncClient(timeout=20.0) as client:
                r = await client.post(
                    endpoint,
                    headers={
                        "authorization": f"Bearer {token}",
                        "content-type": "application/json",
                    },
                    json=body,
                )
            data = r.json()
            if r.status_code < 400:
                return {"ok": True, **{k: data[k] for k in ("public_id", "status", "url", "emailed") if k in data}}
            last_err = data.get("error", f"HTTP {r.status_code}")
        except Exception as e:
            last_err = str(e)
    logger.error("native_sign_failed", signer=signer_email, error=last_err)
    return {"ok": False, "error": last_err}


async def schedule_connector_post(
    connector_id: str,
    payload: dict[str, Any] | str,
    run_at: float | int | str | None = None,
) -> dict[str, Any]:
    """Enqueue a post on the worker-side social scheduler (the Cloudflare-native
    Postiz replacement): D1 `social_posts` + the */10 cron publishes through the
    same dispatch as call_connector. `run_at` accepts unix seconds/ms or an
    ISO-8601 string; None means next tick. Requires the platform bearer.
    """
    if connector_id not in _DISPATCH:
        return {"ok": False, "error": f"unknown connector '{connector_id}'"}
    s = get_settings()
    if not s.cloudflare_api_url or not s.cloudflare_api_token:
        return {"ok": False, "error": "CLOUDFLARE_API_URL/TOKEN not configured"}
    if isinstance(run_at, str):
        try:
            run_at = int(
                datetime.datetime.fromisoformat(run_at.replace("Z", "+00:00")).timestamp() * 1000
            )
        except ValueError:
            return {"ok": False, "error": f"unparseable run_at '{run_at}'"}
    elif isinstance(run_at, (int, float)) and run_at < 10_000_000_000:
        run_at = int(run_at * 1000)  # caller passed seconds — queue stores ms
    body: dict[str, Any] = {"connector": connector_id}
    if isinstance(payload, str):
        body["text"] = payload
    else:
        body["payload"] = payload
    if run_at:
        body["run_at"] = int(run_at)
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            r = await client.post(
                f"{s.cloudflare_api_url.rstrip('/')}/social/schedule",
                headers={
                    "authorization": f"Bearer {s.cloudflare_api_token}",
                    "content-type": "application/json",
                },
                json=body,
            )
        data = r.json()
        if r.status_code >= 400:
            return {"ok": False, "error": data.get("error", f"HTTP {r.status_code}")}
        return {"ok": True, "id": data.get("id"), "run_at": run_at, "queued": True}
    except Exception as e:
        logger.error("social_schedule_failed", id=connector_id, error=str(e))
        return {"ok": False, "error": str(e)}
