from urllib.parse import parse_qs

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app
from backend.spotify import TOKEN_URL


REDIRECT = "http://127.0.0.1:8000/"
CODE_REQUEST = {
    "grant_type": "authorization_code", "client_id": "a" * 32,
    "code": "test-code+with/symbols&=", "code_verifier": "b" * 64,
    "redirect_uri": REDIRECT,
}
TOKENS = {"access_token": "mock-access", "refresh_token": "mock-refresh", "expires_in": 3600,
          "token_type": "Bearer", "scope": "playlist-modify-private"}


@pytest.fixture
def client():
    with TestClient(create_app(Settings(spotify_redirect_uri=REDIRECT))) as client:
        yield client


@pytest.fixture
def upstream(monkeypatch):
    original = httpx.AsyncClient

    def install(handler):
        def factory(*args, **kwargs):
            assert kwargs["follow_redirects"] is False
            assert kwargs["timeout"] == 20
            return original(*args, **kwargs, transport=httpx.MockTransport(handler))
        monkeypatch.setattr(httpx, "AsyncClient", factory)
    return install


def test_pkce_exchange_forwards_the_original_values_to_the_fixed_endpoint(client, upstream):
    calls = []

    def handler(request):
        calls.append(request)
        assert str(request.url) == TOKEN_URL
        assert request.method == "POST"
        assert request.headers["content-type"] == "application/x-www-form-urlencoded"
        assert "authorization" not in request.headers
        assert parse_qs(request.content.decode()) == {key: [value] for key, value in CODE_REQUEST.items()}
        return httpx.Response(200, json={**TOKENS, "unexpected": "not returned"})

    upstream(handler)
    response = client.post("/api/spotify/token", json=CODE_REQUEST, headers={"Origin": "http://testserver"})
    assert response.status_code == 200 and response.json() == TOKENS
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["pragma"] == "no-cache"
    assert len(calls) == 1


def test_refresh_needs_no_secret_and_can_omit_a_replacement_refresh_token(client, upstream):
    payload = {"grant_type": "refresh_token", "client_id": "a" * 32, "refresh_token": "mock-old-refresh"}

    def handler(request):
        assert parse_qs(request.content.decode()) == {key: [value] for key, value in payload.items()}
        return httpx.Response(200, json={key: value for key, value in TOKENS.items() if key != "refresh_token"})

    upstream(handler)
    response = client.post("/api/spotify/token", json=payload)
    assert response.status_code == 200
    assert "refresh_token" not in response.json()


@pytest.mark.parametrize("override", [
    {"code_verifier": "too-short"}, {"client_id": "bad-id"}, {"code": ""},
    {"grant_type": "client_credentials"}, {"client_secret": "not-supported"},
    {"url": "https://untrusted.example/token"}, {"code_verifier": "!" * 64},
])
def test_invalid_or_expanded_requests_are_rejected_before_contacting_spotify(client, upstream, override):
    def handler(request):
        pytest.fail("Invalid input must not reach Spotify")
    upstream(handler)
    response = client.post("/api/spotify/token", json={**CODE_REQUEST, **override})
    assert response.status_code == 422
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("change,headers,status", [
    ({"redirect_uri": "http://untrusted.example/"}, {}, 400),
    ({}, {"Origin": "https://untrusted.example"}, 403),
])
def test_redirect_and_origin_must_match_the_local_application(client, upstream, change, headers, status):
    def handler(request):
        pytest.fail("Mismatched redirect/origin must not reach Spotify")
    upstream(handler)
    response = client.post("/api/spotify/token", json={**CODE_REQUEST, **change}, headers=headers)
    assert response.status_code == status


@pytest.mark.parametrize("status,error,expected", [
    (400, "invalid_grant", "expired or was already used"),
    (401, "invalid_client", "rejected the client ID"),
    (400, "invalid_request", "exact redirect URI"),
    (400, "invalid_scope", "requested permissions"),
    (403, "access_denied", "test-user access"),
])
def test_authorization_errors_are_actionable_without_echoing_upstream_credentials(client, upstream, status, error, expected):
    upstream(lambda request: httpx.Response(status, json={"error": error, "error_description": "do-not-echo-private-request-data"}))
    response = client.post("/api/spotify/token", json=CODE_REQUEST)
    assert response.status_code == status
    assert expected in response.json()["detail"]
    assert "do-not-echo" not in response.text
    assert CODE_REQUEST["code"] not in response.text
    assert response.headers["cache-control"] == "no-store"


def test_expired_refresh_token_tells_the_user_to_reconnect(client, upstream):
    upstream(lambda request: httpx.Response(400, json={"error": "invalid_grant"}))
    response = client.post("/api/spotify/token", json={"grant_type": "refresh_token", "client_id": "a" * 32, "refresh_token": "mock-refresh"})
    assert response.status_code == 400
    assert "session expired or was revoked" in response.json()["detail"]


@pytest.mark.parametrize("kind,status,expected", [
    (httpx.ConnectError, 502, "local server could not reach"),
    (httpx.ReadTimeout, 504, "timed out"),
])
def test_upstream_transport_failures_have_distinct_messages_and_are_not_retried(client, upstream, kind, status, expected):
    calls = []
    def handler(request):
        calls.append(request)
        raise kind("private diagnostic detail", request=request)
    upstream(handler)
    response = client.post("/api/spotify/token", json=CODE_REQUEST)
    assert response.status_code == status
    assert expected in response.json()["detail"]
    assert "private diagnostic" not in response.text
    assert len(calls) == 1


def test_rate_limit_is_preserved_without_replaying_a_login_code(client, upstream):
    calls = []
    def handler(request):
        calls.append(request)
        return httpx.Response(429, headers={"Retry-After": "30"})
    upstream(handler)
    response = client.post("/api/spotify/token", json=CODE_REQUEST)
    assert response.status_code == 429
    assert response.headers["retry-after"] == "30"
    assert "30 seconds" in response.json()["detail"]
    assert len(calls) == 1


@pytest.mark.parametrize("status,data", [
    (500, {}), (302, {}), (200, {"access_token": "private-value"}),
    (200, {**TOKENS, "expires_in": 0}), (200, {**TOKENS, "access_token": ""}),
])
def test_bad_upstream_statuses_and_token_shapes_are_controlled_502s(client, upstream, status, data):
    upstream(lambda request: httpx.Response(status, json=data, headers={"Location": "https://untrusted.example/"}))
    response = client.post("/api/spotify/token", json=CODE_REQUEST)
    assert response.status_code == 502
    assert "private-value" not in response.text


def test_non_json_upstream_success_is_not_reported_as_a_valid_login(client, upstream):
    upstream(lambda request: httpx.Response(200, text="not-json"))
    response = client.post("/api/spotify/token", json=CODE_REQUEST)
    assert response.status_code == 502
    assert "invalid token response" in response.json()["detail"]
