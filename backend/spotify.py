"""Same-origin relay for Spotify's PKCE token exchange and refresh.

The destination is fixed, redirects are disabled, and no client secret is used.
Tokens and authorization codes are neither logged nor written to storage.
"""

import httpx
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import ValidationError

from .config import Settings
from .models import SpotifyCodeExchange, SpotifyTokenRequest, SpotifyTokenResponse


TOKEN_URL = "https://accounts.spotify.com/api/token"
NO_CACHE = {"Cache-Control": "no-store", "Pragma": "no-cache"}


def fail(status: int, detail: str, headers: dict | None = None):
    raise HTTPException(status_code=status, detail=detail, headers={**NO_CACHE, **(headers or {})})


def create_spotify_router(settings: Settings) -> APIRouter:
    router = APIRouter(prefix="/api/spotify", tags=["Spotify"])

    @router.post("/token", response_model=SpotifyTokenResponse, response_model_exclude_none=True)
    async def token(payload: SpotifyTokenRequest, request: Request, response: Response):
        origin = request.headers.get("origin")
        if origin and origin != str(request.base_url).rstrip("/"):
            fail(403, "Start Spotify sign-in from the Resonance app in this browser tab.")
        if isinstance(payload, SpotifyCodeExchange) and payload.redirect_uri != settings.spotify_redirect_uri:
            fail(400, "The redirect URI does not match the app configuration. Reopen the app and start Spotify sign-in again.")
        try:
            async with httpx.AsyncClient(timeout=20, follow_redirects=False) as client:
                upstream = await client.post(TOKEN_URL, data=payload.model_dump(), headers={"Accept": "application/json"})
        except httpx.TimeoutException:
            fail(504, "Spotify's token service timed out. Start a new Spotify connection and try again.")
        except httpx.RequestError:
            fail(502, "The local server could not reach Spotify's token service. Check its internet connection and try again.")

        try:
            data = upstream.json()
        except ValueError:
            data = {}
        if not isinstance(data, dict):
            data = {}
        if upstream.status_code == 429:
            delay = upstream.headers.get("Retry-After", "")
            if delay.isdigit() and len(delay) <= 6:
                delay = str(min(int(delay), 3600))
                fail(429, f"Spotify is limiting sign-in requests. Try again in {delay} seconds.", {"Retry-After": delay})
            fail(429, "Spotify is limiting sign-in requests. Wait a little before reconnecting.")
        if upstream.status_code in (400, 401, 403):
            error = data.get("error")
            if error == "invalid_client":
                detail = "Spotify rejected the client ID. Copy the Client ID from your Spotify app settings and reconnect."
            elif error == "invalid_grant":
                detail = ("The Spotify login code expired or was already used. Start a new Spotify connection."
                          if isinstance(payload, SpotifyCodeExchange)
                          else "Your Spotify session expired or was revoked. Reconnect your Spotify account.")
            elif error == "invalid_request":
                detail = "Spotify rejected the sign-in request. Check the exact redirect URI in your Spotify app settings and reconnect."
            elif error == "invalid_scope":
                detail = "Spotify rejected the requested permissions. Start a new connection and authorize private playlist access."
            elif upstream.status_code == 403:
                detail = "Spotify denied sign-in. Check your app's test-user access and the app owner's Premium subscription."
            else:
                detail = "Spotify rejected authorization. Check your app settings and start a new Spotify connection."
            # Do not echo arbitrary error_description or request credentials.
            fail(upstream.status_code, detail)
        if not 200 <= upstream.status_code < 300:
            fail(502, "Spotify's token service is temporarily unavailable. Try a new connection shortly.")
        try:
            result = SpotifyTokenResponse.model_validate(data)
        except ValidationError:
            fail(502, "Spotify returned an invalid token response. Start a new Spotify connection.")
        response.headers.update(NO_CACHE)
        return result

    return router
