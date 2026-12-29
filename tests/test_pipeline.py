import asyncio
import math
from pathlib import Path

import pytest
import httpx
from fastapi.testclient import TestClient

from backend.config import ROOT, Settings
from backend.main import create_app
from backend.models import Preferences, RecommendationRequest
from backend.pipeline import ModelUnavailable, MusicPipeline, cosine
from backend.catalog import load_catalog
from recommender import Recommender


class Extractor:
    def __init__(self, preferences=None, error=False):
        self.preferences = preferences or Preferences(moods=["calm"], activities=["study"])
        self.error = error
        self.calls = 0

    async def ainvoke(self, payload):
        self.calls += 1
        if self.error:
            raise ConnectionError("test model unavailable")
        return self.preferences


class Embeddings:
    def __init__(self):
        self.document_calls = 0

    async def aembed_documents(self, documents):
        self.document_calls += 1
        return [[1.0, 0.0] if "Vocals: instrumental" in doc else [0.1, 0.9] for doc in documents]

    async def aembed_query(self, query):
        return [1.0, 0.0]


@pytest.fixture
def pipeline(tmp_path):
    return MusicPipeline(Settings(embedding_cache_dir=tmp_path), extractor=Extractor(), embedder=Embeddings())


def run(coro):
    return asyncio.run(coro)


def test_cosine_math():
    assert cosine([1, 0], [1, 0]) == 1
    assert cosine([1, 0], [0, 1]) == 0
    assert cosine([1, 0], [-1, 0]) == -1
    assert cosine([0, 0], [1, 0]) == 0
    with pytest.raises(ValueError):
        cosine([1], [1, 0])


def test_catalog_integrity_and_exact_title():
    tracks = load_catalog()
    assert len(tracks) == 100
    assert len({t.id for t in tracks}) == 100
    results = Recommender(tracks).recommend("Munbe Vaa")
    assert results[0].track.id == "042"


def test_baseline_unknown_terms_do_not_invent_results():
    assert Recommender(load_catalog()).recommend("xzyqblorg") == []


def test_baseline_needs_no_model(pipeline):
    result = run(pipeline.recommend(RecommendationRequest(query="study focus", mode="baseline", vocals="instrumental")))
    assert result.songs
    assert all(song.vocals == "instrumental" for song in result.songs)
    assert pipeline.extractor.calls == 0
    assert pipeline.embedder.document_calls == 0


def test_smart_enforces_negation_and_uses_langchain_result(pipeline):
    result = run(pipeline.recommend(RecommendationRequest(query="calm music for studying without vocals")))
    assert pipeline.extractor.calls == 1
    assert result.preferences.vocals == "instrumental"
    assert result.songs and all(s.vocals == "instrumental" for s in result.songs)
    assert set(song.id for song in result.songs) <= {track.id for track in pipeline.tracks}


def test_explicit_ui_filter_overrides_extracted_preference(tmp_path):
    pipeline = MusicPipeline(Settings(embedding_cache_dir=tmp_path),
                             extractor=Extractor(Preferences(language="Hindi")), embedder=Embeddings())
    result = run(pipeline.recommend(RecommendationRequest(query="romantic songs", language="Tamil")))
    assert result.songs and all(s.language == "Tamil" for s in result.songs)


def test_exclusions_and_unknown_filters_are_never_relaxed(tmp_path):
    pipeline = MusicPipeline(Settings(embedding_cache_dir=tmp_path),
                             extractor=Extractor(Preferences(excluded_genres=["Ambient"])), embedder=Embeddings())
    result = run(pipeline.recommend(RecommendationRequest(query="calm music without Ambient")))
    assert all(song.genre != "Ambient" for song in result.songs)
    result = run(pipeline.recommend(RecommendationRequest(query="calm music", genre="No such genre")))
    assert result.songs == []
    assert any("No catalog tracks" in warning for warning in result.warnings)


def test_hallucinated_hard_constraints_are_removed(pipeline):
    parsed = Preferences(genre="Rock", language="Hindi", excluded_genres=["Pop", "Hip Hop"])
    grounded = pipeline.safety_preferences("calm instrumental music for studying", parsed)
    assert grounded.genre is None and grounded.language is None
    assert grounded.excluded_genres == []
    assert grounded.vocals == "instrumental"


def test_explicit_language_and_broad_rock_exclusions_are_enforced(pipeline):
    prefs = pipeline.safety_preferences("happy music, no Hindi or rock", Preferences())
    assert "Hindi" in prefs.excluded_languages
    assert "Rock" in prefs.excluded_genres
    tracks = pipeline.filter_tracks(prefs)
    assert tracks and all(track.language != "Hindi" and "rock" not in track.genre.casefold() for track in tracks)


def test_negative_instrumental_preference_is_not_reversed(pipeline):
    prefs = pipeline.safety_preferences("relaxing songs, no instrumentals", Preferences())
    assert prefs.vocals == "sung"


def test_conflicting_language_and_instrumental_warns_without_ignoring_filters(pipeline):
    result = run(pipeline.recommend(RecommendationRequest(query="study", language="Tamil", vocals="instrumental")))
    assert not result.songs
    assert any("Language describes" in warning for warning in result.warnings)


def test_cache_is_reused_and_invalidated_by_model(tmp_path):
    settings = Settings(embedding_cache_dir=tmp_path)
    first = MusicPipeline(settings, extractor=Extractor(), embedder=Embeddings())
    run(first.ensure_embeddings())
    second = MusicPipeline(settings, extractor=Extractor(), embedder=Embeddings())
    run(second.ensure_embeddings())
    assert second.embedder.document_calls == 0
    changed = MusicPipeline(settings.model_copy(update={"ollama_embed_model": "another-model"}),
                            extractor=Extractor(), embedder=Embeddings())
    run(changed.ensure_embeddings())
    assert changed.embedder.document_calls == 1


def test_failed_model_does_not_silently_claim_smart_recommendations(tmp_path):
    pipeline = MusicPipeline(Settings(embedding_cache_dir=tmp_path), extractor=Extractor(error=True), embedder=Embeddings())
    with pytest.raises(ModelUnavailable):
        run(pipeline.recommend(RecommendationRequest(query="calm songs")))
    result = run(pipeline.recommend(RecommendationRequest(query="calm songs", mode="baseline")))
    assert result.mode == "baseline" and result.songs


def test_api_validates_input_and_has_no_secret_or_source_routes(pipeline):
    settings = Settings(spotify_client_id="public-id", embedding_cache_dir=Path("/tmp/unused-test-cache"))
    with TestClient(create_app(settings, pipeline)) as client:
        for payload in ({"query": " "}, {"query": "x" * 1001}, {"query": "study", "limit": True},
                        {"query": "study", "limit": 100}, {"query": "study", "mode": "unknown"}):
            assert client.post("/api/recommend", json=payload).status_code == 422
        config = client.get("/api/config")
        assert config.status_code == 200 and config.json()["catalog_size"] == 100
        assert "secret" not in config.text.lower()
        assert client.get("/.env").status_code == 404
        assert client.get("/backend/config.py").status_code == 404
        result = client.post("/api/recommend", json={"query": "study focus", "mode": "baseline"})
        assert result.status_code == 200
        assert result.json()["songs"]
        assert result.headers["cache-control"] == "no-store"
        assert "frame-ancestors 'none'" in result.headers["content-security-policy"]
        assert client.get("/").status_code == 200
        assert client.get("/assets/app.js").status_code == 200
        assert client.get("/icon.svg").status_code == 200


def test_api_model_failure_is_actionable_503(tmp_path):
    settings = Settings(embedding_cache_dir=tmp_path)
    pipeline = MusicPipeline(settings, extractor=Extractor(error=True), embedder=Embeddings())
    with TestClient(create_app(settings, pipeline)) as client:
        response = client.post("/api/recommend", json={"query": "calm songs"})
        assert response.status_code == 503
        assert "Ollama" in response.json()["detail"]


@pytest.mark.parametrize("state", ["ready", "no-models", "offline"])
def test_readiness_is_independent_of_spotify_credentials(pipeline, monkeypatch, state):
    original = httpx.AsyncClient

    def handler(request):
        assert request.url.path == "/api/tags"
        if state == "offline":
            raise httpx.ConnectError("Ollama is stopped", request=request)
        models = [{"name": "llama3.2:3b"}, {"name": "all-minilm:latest"}] if state == "ready" else []
        return httpx.Response(200, json={"models": models})

    def factory(*args, **kwargs):
        kwargs["transport"] = httpx.MockTransport(handler)
        return original(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", factory)
    with TestClient(create_app(Settings(spotify_client_id=""), pipeline)) as client:
        response = client.get("/api/health")
        assert response.status_code == 200
        assert response.json()["status"] == "ok"
        assert response.json()["ollama_reachable"] == (state != "offline")
        assert response.json()["chat_ready"] == (state == "ready")
        assert response.json()["embeddings_ready"] == (state == "ready")
        assert client.get("/api/config").json()["spotify_client_id"] == ""


def test_api_starts_without_a_frontend_build(pipeline, monkeypatch, tmp_path):
    monkeypatch.setattr("backend.main.ROOT", tmp_path)
    with TestClient(create_app(Settings(), pipeline)) as client:
        assert client.get("/").status_code == 503
        assert client.get("/api/config").status_code == 200
        response = client.post("/api/recommend", json={"query": "study focus", "mode": "baseline"})
        assert response.status_code == 200


def test_bad_csv_is_rejected(tmp_path):
    path = tmp_path / "invalid.csv"
    path.write_text("id,title\n001,A track\n")
    with pytest.raises(ValueError, match="missing columns"):
        load_catalog(path)
