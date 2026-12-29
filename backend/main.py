import asyncio
import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import ROOT, Settings
from .models import RecommendationRequest, RecommendationResponse
from .pipeline import ModelUnavailable, MusicPipeline
from .spotify import create_spotify_router


def create_app(settings: Settings | None = None, pipeline: MusicPipeline | None = None) -> FastAPI:
    settings = settings or Settings()
    pipeline = pipeline or MusicPipeline(settings)
    app = FastAPI(title="Resonance Music Recommender", version="0.1.0")
    app.state.pipeline = pipeline
    app.include_router(create_spotify_router(settings))

    @app.middleware("http")
    async def response_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Frame-Options"] = "DENY"
        if request.url.path not in ("/docs", "/redoc", "/docs/oauth2-redirect"):
            response.headers["Content-Security-Policy"] = (
                "default-src 'self'; script-src 'self'; style-src 'self'; "
                "img-src 'self' https://i.scdn.co; "
                "connect-src 'self' https://accounts.spotify.com https://api.spotify.com; "
                "frame-src https://open.spotify.com; object-src 'none'; base-uri 'self'; "
                "form-action 'self'; frame-ancestors 'none'"
            )
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/api/health")
    async def health():
        models = []
        reachable = False
        try:
            async with httpx.AsyncClient(timeout=3) as client:
                response = await client.get(settings.ollama_base_url.rstrip("/") + "/api/tags")
                response.raise_for_status()
                payload = response.json()
                if not isinstance(payload, dict) or not isinstance(payload.get("models", []), list):
                    raise ValueError("Invalid Ollama model list")
                models = [model["name"] for model in payload.get("models", [])
                          if isinstance(model, dict) and isinstance(model.get("name"), str)]
                reachable = True
        except (httpx.HTTPError, ValueError, KeyError):
            pass
        def installed(name):
            return name in models or name + ":latest" in models
        return {"status": "ok", "catalog_size": len(pipeline.tracks),
                "ollama_reachable": reachable, "chat_model": settings.ollama_chat_model,
                "embedding_model": settings.ollama_embed_model,
                "chat_ready": installed(settings.ollama_chat_model),
                "embeddings_ready": installed(settings.ollama_embed_model)}

    @app.get("/api/config")
    async def config():
        return {"spotify_client_id": settings.spotify_client_id,
                "spotify_redirect_uri": settings.spotify_redirect_uri,
                "genres": sorted({track.genre for track in pipeline.tracks}),
                "languages": sorted({track.language for track in pipeline.tracks if track.language != "None"}),
                "catalog_size": len(pipeline.tracks), "profile_personalization": True}

    @app.post("/api/recommend", response_model=RecommendationResponse)
    async def recommend(payload: RecommendationRequest):
        try:
            steps = 4 if payload.profile else 3  # Intent, cold catalog, prompt, and optional profile embedding.
            return await asyncio.wait_for(pipeline.recommend(payload), timeout=settings.inference_timeout * steps + 5)
        except ModelUnavailable as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except TimeoutError as exc:
            raise HTTPException(status_code=504, detail="Local inference timed out. Try a smaller model or TF-IDF baseline.") from exc

    # Only the built frontend is public; .env, caches, and source cannot be served.
    dist = ROOT / "frontend" / "dist"
    if (dist / "index.html").is_file() and (dist / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

        @app.get("/")
        async def index():
            return FileResponse(dist / "index.html", headers={"Cache-Control": "no-store"})

        @app.get("/icon.svg")
        async def icon():
            return FileResponse(dist / "icon.svg", media_type="image/svg+xml")
    else:
        @app.get("/")
        async def missing_frontend():
            return JSONResponse({"message": "Build the frontend first: cd frontend && npm install && npm run build",
                                 "api_docs": "/docs"}, status_code=503)
    return app


app = create_app()
