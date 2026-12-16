"""Small bounded transport. Every caller pins an origin and an explicit role.

No redirects, cookies, environment proxies, .env files or automatic write retries.
"""
from __future__ import annotations

import hashlib
import http.client
import json
import re
import secrets
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit

from . import PROTOCOL


class Stopped(Exception):
    """A safe-to-display reason. Never include an unknown server body."""


def code(value: str) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}", value):
        raise Stopped("A short identifier is required.")
    return value


def token(value: str) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{40,128}", value):
        raise Stopped("Missing or invalid scoped credential.")
    return value


def origin(value: str, mode: str) -> str:
    try:
        url = urlsplit(value)
        valid = value == f"{url.scheme}://{url.netloc}" and not url.username and not url.password
        if mode == "fixture":
            valid = valid and bool(url.port) and bool(re.fullmatch(r"http://127\.0\.0\.1:[1-9]\d{0,4}", value))
        elif mode == "pilot":
            valid = valid and bool(re.fullmatch(r"https://[a-z0-9.-]+\.[a-z]{2,}(?::[1-9]\d{0,4})?", value))
            valid = valid and (url.port or 443) <= 65535
        else:
            valid = False
    except (ValueError, TypeError):
        valid = False
    if not valid:
        raise Stopped("Expected a pinned origin for this mode.")
    return value


def checksum(payload: Any) -> str:
    return hashlib.sha256(json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()


@dataclass(frozen=True)
class Result:
    status: int
    headers: dict[str, str]
    body: bytes

    def json(self) -> dict[str, Any]:
        if self.headers.get("content-type", "").split(";")[0].strip() == "application/json":
            try:
                obj = json.loads(self.body)
                if isinstance(obj, dict):
                    return obj
            except (ValueError, UnicodeError, RecursionError):
                pass
        raise Stopped("Malformed observation. Stop and review the destination.")


def request(
    host: str, mode: str, path: str, *, key: str | None = None,
    data: bytes | None = None, mime: str = "application/json",
    release: str | None = None, limit: int = 262144, timeout: float = 5.0,
) -> Result:
    url = urlsplit(origin(host, mode))
    if not re.fullmatch(r"/[a-zA-Z0-9_./-]*", path) or "//" in path or ".." in path:
        raise Stopped("Invalid endpoint.")
    cls = http.client.HTTPSConnection if url.scheme == "https" else http.client.HTTPConnection
    conn = cls(url.hostname, port=url.port, timeout=timeout)
    headers = {"User-Agent": "Lazynext-Preview/1", "Cache-Control": "no-store"}
    if key:
        headers["Authorization"] = "Bearer " + token(key)
    if data is not None:
        headers["Content-Type"] = mime
    if release:
        headers["X-Lazynext-Release"] = code(release)
        headers["X-Lazynext-Preview"] = "sandbox"
    try:
        conn.request("GET" if data is None else "POST", path, body=data, headers=headers)
        response = conn.getresponse()
        body = response.read(limit + 1)
        if len(body) > limit:
            raise Stopped("Response exceeded the agreed size.")
        return Result(response.status, {k.lower(): v.strip() for k, v in response.getheaders()}, body)
    except (OSError, http.client.HTTPException, ValueError):
        raise Stopped("No confirmed response. Check the current revision before any retry.") from None
    finally:
        conn.close()


class Client:
    def __init__(self, host: str, mode: str, space: str, key: str):
        self.origin = origin(host, mode)
        self.mode, self.space, self._key = mode, code(space), token(key)

    def _call(self, area: str, issue: str | None, payload: dict | None = None) -> dict:
        endpoint = "/delivery/" + code(area)
        if issue is not None:
            endpoint += "/" + code(issue)
        result = request(self.origin, self.mode, endpoint, key=self._key,
                         data=json.dumps(payload).encode() if payload is not None else None,
                         limit=4194304 if area == "export" else 262144)
        if result.status != 200:
            message = {
                400: "Review required fields and limits.",
                401: "Check the scoped credential.",
                403: "This role is not authorized.",
                404: "Unknown job.",
                409: "State changed, check the latest evidence before continuing.",
                410: "Permission expired or was revoked.",
                503: "Service unavailable. Reconcile before any retry.",
            }.get(result.status, "Unexpected response.")
            raise Stopped(f"Delivery request stopped ({result.status}). {message}")
        return result.json()

    def get(self, area: str, issue: str | None = None) -> dict:
        value = self._call(area, issue)
        if issue and value.get("id") != issue:
            raise Stopped("Wrong issue.")
        scope = value.get("scope", value)
        if area in {"jobs", "review", "board", "export"} and (
            scope.get("space") != self.space or (area != "export" and scope.get("mode") != self.mode)
            or (area != "board" and value.get("protocol") != PROTOCOL)
        ):
            raise Stopped("Wrong protocol, workspace or data mode.")
        return value

    def post(self, issue: str, revision: int, action: str, data: dict, *, operation: str | None = None) -> dict:
        result = self._call("tickets", issue, {
            "revision": revision, "action": action, "operation": operation or secrets.token_hex(16), "data": data,
        })
        if result.get("revision") != revision + 1 or result.get("replay") is not False:
            raise Stopped("Uncertain or already recorded command. Read the ticket again.")
        return result
