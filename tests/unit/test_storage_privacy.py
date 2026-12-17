"""Read only domain settings. Never use object URLs or retrieve any contents."""

import httpx
import pytest

from scripts.check_storage_privacy import Unverified, verify


def check(managed, custom, *, extra=None, status=200, success=True, secondary=False):
    account = "b" * 32
    config = {"CLOUDFLARE_ACCOUNT_ID": account, "CLOUDFLARE_R2_AUDIT_TOKEN": "mock",
              "CLOUDFLARE_API_TOKEN": "unused", **(extra or {})}
    def respond(req):
        assert req.method == "GET" and req.url.host == "api.cloudflare.com"
        assert req.headers["Authorization"] == "Bearer mock"
        assert req.url.path.startswith(f"/client/v4/accounts/{account}/r2/buckets/")
        assert "/objects" not in req.url.path
        assert req.url.path.split("/")[-2] == "domains"
        if secondary and "/uploads/" in req.url.path:
            data = {"managed": {"enabled": False}, "custom": {"domains": []}}
        else:
            data = {"managed": managed, "custom": custom}
        return httpx.Response(status, json={"success": success, "result": data[req.url.path.split("/")[-1]]},
                              headers={"location": "https://other.example.test"})
    with httpx.Client(transport=httpx.MockTransport(respond)) as client:
        return verify(client, config, "uploads")


def test_requires_both_access_routes_closed():
    assert check({"enabled": False}, {"domains": []})
    assert not check({"enabled": True}, {"domains": []})
    assert not check({"enabled": False}, {"domains": [{"enabled": True}]})
    assert not check({"enabled": True}, {"domains": []}, extra={"R2_BUCKET": "second"}, secondary=True)


@pytest.mark.parametrize("status", [301, 401, 404, 503])
def test_cannot_infer_privacy_from_an_unavailable_settings_api(status):
    with pytest.raises(Unverified):
        check({"enabled": False}, {"domains": []}, status=status)


@pytest.mark.parametrize("managed,custom,options", [
    ({}, {"domains": []}, {}),
    ({"enabled": 0}, {"domains": []}, {}),
    ({"enabled": False}, {}, {}),
    ({"enabled": False}, {"domains": None}, {}),
    ({"enabled": False}, {"domains": []}, {"success": False}),
    ({"enabled": False}, {"domains": []}, {"extra": {"R2_BUCKET": "path/extra"}}),
    ({"enabled": False}, {"domains": []}, {"extra": {"CLOUDFLARE_R2_AUDIT_TOKEN": ""}}),
])
def test_malformed_configuration_never_passes(managed, custom, options):
    with pytest.raises(Unverified):
        check(managed, custom, **options)
