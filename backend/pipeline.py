"""Fixed LangChain workflow: extract intent, enforce filters, retrieve real songs.

The LLM cannot create song records or execute Spotify actions. Only independently
written catalog descriptions are embedded; Spotify API responses stay outside NLP.
"""

import asyncio
import hashlib
import json
import math
import re
import time
from dataclasses import asdict
from pathlib import Path

from langchain_ollama import OllamaEmbeddings

from recommender import Recommender, tokenize

from .catalog import Track, load_catalog
from .config import Settings
from .intent import IntentExtractor, IntentUnavailable
from .models import AppliedProfile, Preferences, RankingProfile, RecommendationRequest, RecommendationResponse, SongResult


PROFILE_WEIGHT = 0.25


class ModelUnavailable(RuntimeError):
    pass


def cosine(left: list[float], right: list[float]) -> float:
    if len(left) != len(right) or not left:
        raise ValueError("Embedding dimensions do not match")
    denominator = math.sqrt(sum(x * x for x in left) * sum(x * x for x in right))
    return sum(a * b for a, b in zip(left, right)) / denominator if denominator else 0.0


class MusicPipeline:
    def __init__(self, settings: Settings, *, extractor=None, embedder=None):
        self.settings = settings
        self.tracks = load_catalog(settings.catalog_path)
        self.baseline = Recommender(self.tracks)
        self.intent = IntentExtractor(settings, genres={track.genre for track in self.tracks},
                                      languages={track.language for track in self.tracks}, runner=extractor)
        self.extractor = self.intent.chain  # Preserve the injected-runner inspection used by existing callers/tests.
        self.embedder = embedder or OllamaEmbeddings(
            model=settings.ollama_embed_model, base_url=settings.ollama_base_url,
            client_kwargs={"timeout": settings.inference_timeout},
            async_client_kwargs={"timeout": settings.inference_timeout},
        )
        self.documents = [self.document(track) for track in self.tracks]
        self.vectors = None
        self.embedding_lock = asyncio.Lock()
        # Limit model work on a laptop rather than queuing unbounded generations.
        self.inference_lock = asyncio.Semaphore(1)

    @staticmethod
    def document(track: Track) -> str:
        return (f"{track.title} by {track.artist}. Genre: {track.genre}. "
                f"Language: {track.language}. Vocals: {track.vocals}. "
                f"Mood: {track.moods}. Suitable for: {track.activities}. {track.description}")

    def cache_path(self) -> Path:
        key = json.dumps([self.settings.ollama_base_url, self.settings.ollama_embed_model,
                          self.documents], ensure_ascii=False).encode()
        return self.settings.embedding_cache_dir / (hashlib.sha256(key).hexdigest() + ".json")

    def valid_vectors(self, vectors) -> bool:
        return (isinstance(vectors, list) and len(vectors) == len(self.tracks)
                and bool(vectors) and isinstance(vectors[0], list) and bool(vectors[0])
                and all(isinstance(v, list) and len(v) == len(vectors[0])
                        and all(isinstance(x, (int, float)) and math.isfinite(x) for x in v)
                        for v in vectors))

    async def ensure_embeddings(self) -> list[list[float]]:
        async with self.embedding_lock:
            if self.vectors is not None:
                return self.vectors
            path = self.cache_path()
            try:
                cached = json.loads(path.read_text(encoding="utf-8"))
                if self.valid_vectors(cached):
                    self.vectors = cached
                    return cached
            except (OSError, ValueError, TypeError):
                pass
            vectors = await self.embedder.aembed_documents(self.documents)
            if not self.valid_vectors(vectors):
                raise ValueError("The embedding model returned an invalid catalog index")
            self.vectors = vectors
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
                temporary = path.with_suffix(".tmp")
                temporary.write_text(json.dumps(vectors), encoding="utf-8")
                temporary.replace(path)
            except OSError:
                pass  # Retrieval remains usable if the optional cache is read-only.
            return vectors

    def safety_preferences(self, query: str, prefs: Preferences) -> Preferences:
        """Compatibility entry point; source grounding is owned by the intent module."""
        return self.intent.ground(query, prefs)

    def filter_tracks(self, prefs: Preferences) -> list[Track]:
        excluded = {genre.casefold() for genre in prefs.excluded_genres}
        excluded_languages = {language.casefold() for language in prefs.excluded_languages}
        return [track for track in self.tracks
                if (not prefs.genre or track.genre.casefold() == prefs.genre.casefold())
                and (not prefs.language or track.language.casefold() == prefs.language.casefold())
                and (not prefs.vocals or track.vocals == prefs.vocals)
                and (not prefs.artist or prefs.artist.casefold() in track.artist.casefold())
                and track.language.casefold() not in excluded_languages
                and not any(re.search(r"\b" + re.escape(genre) + r"\b", track.genre.casefold()) for genre in excluded)]

    def result(self, track: Track, score: float, query: str, prefs: Preferences,
               profile: RankingProfile | None = None) -> SongResult:
        evidence_text = query + " " + " ".join(prefs.moods + prefs.activities)
        if profile:
            evidence_text += " " + profile.mood + " " + profile.notes
        query_terms = set(tokenize(evidence_text))
        tags = list(dict.fromkeys(tokenize(track.moods + " " + track.activities)))
        matched = [term for term in tags if term in query_terms]
        evidence = ", ".join(matched[:4]) if matched else ", ".join(track.moods.split()[:3])
        explanation = f"Catalog tags: {evidence}. {track.description}."
        if prefs.vocals == "instrumental":
            explanation += " Matches your instrumental-only filter."
        if profile:
            explanation += f" Ranked with your {profile.mood} mood and written notes ({PROFILE_WEIGHT:.0%} similarity weight)."
        data = asdict(track)
        data.update(moods=track.moods.split(), activities=track.activities.split(),
                    score=round(score, 6), matched_terms=matched, explanation=explanation)
        return SongResult(**data)

    async def recommend(self, request: RecommendationRequest) -> RecommendationResponse:
        started = time.perf_counter()
        prefs = Preferences()
        warnings = []
        if request.mode == "smart":
            try:
                async with self.inference_lock:
                    prefs = await self.intent.extract(request.query)
            except IntentUnavailable as exc:
                raise ModelUnavailable(str(exc)) from exc
        # Explicit UI selections always override model-inferred constraints.
        for field in ("genre", "language", "vocals"):
            if getattr(request, field):
                setattr(prefs, field, getattr(request, field))
        if request.mode != "smart":
            warnings.append("This comparison mode uses only the selected filters; it does not parse natural-language constraints.")
        candidates = self.filter_tracks(prefs)
        if prefs.language and prefs.vocals == "instrumental":
            warnings.append("Language describes sung vocals in this catalog. Remove the language preference from the prompt and filters to find instrumentals.")
        allowed_ids = {track.id for track in candidates}
        # Keep profile text out of intent extraction: it is a soft ranking signal,
        # never a source of new filters or a way to override the current request.
        profile_text = f"{request.profile.mood}. {request.profile.notes}".strip() if request.profile else None
        if request.mode == "baseline":
            matches = self.baseline.rank(request.query)
            ranked = [(result.track, result.score) for result in matches if result.track.id in allowed_ids]
            if profile_text and ranked:
                profile_scores = {result.track.id: result.score for result in self.baseline.rank(profile_text)}
                ranked = [(track, (1 - PROFILE_WEIGHT) * score + PROFILE_WEIGHT * profile_scores.get(track.id, 0.0))
                          for track, score in ranked]
                ranked.sort(key=lambda item: (-item[1], item[0].id))
        elif candidates:
            try:
                async with self.inference_lock:
                    vectors = await asyncio.wait_for(self.ensure_embeddings(), self.settings.inference_timeout)
                    search = request.query
                    if request.mode == "smart":
                        search += " " + " ".join(prefs.moods + prefs.activities)
                    query_vector = await asyncio.wait_for(
                        self.embedder.aembed_query(search), self.settings.inference_timeout)
                    profile_vector = await asyncio.wait_for(
                        self.embedder.aembed_query(profile_text), self.settings.inference_timeout) if profile_text else None
                ranked = [(track, cosine(query_vector, vector))
                          for track, vector in zip(self.tracks, vectors) if track.id in allowed_ids]
                # Retain positive prompt matches; a profile alone cannot introduce
                # a track that has no similarity to the current prompt.
                if profile_vector is not None:
                    profile_scores = {track.id: max(0.0, cosine(profile_vector, vector))
                                      for track, vector in zip(self.tracks, vectors) if track.id in allowed_ids}
                    ranked = [(track, (1 - PROFILE_WEIGHT) * score + PROFILE_WEIGHT * profile_scores[track.id])
                              for track, score in ranked if score > 0]
                ranked = sorted(((track, score) for track, score in ranked if score > 0),
                                key=lambda item: (-item[1], item[0].id))
            except Exception as exc:
                raise ModelUnavailable(
                    f"Could not retrieve embeddings from {self.settings.ollama_embed_model}. "
                    "Start Ollama and install the embedding model, or choose TF-IDF baseline."
                ) from exc
        else:
            ranked = []
        if not ranked:
            warnings.append("No catalog tracks match this request and its filters. Try a broader description or clear a filter.")
        applied = request.profile if ranked else None
        if request.profile and not applied:
            warnings.append(f"The {request.profile.mood} profile could not influence ranking because no tracks matched the prompt and filters.")
        songs = [self.result(track, score, request.query, prefs, applied) for track, score in ranked[:request.limit]]
        return RecommendationResponse(mode=request.mode, preferences=prefs, songs=songs, warnings=warnings,
                                      elapsed_ms=round((time.perf_counter() - started) * 1000, 1),
                                      catalog_size=len(self.tracks),
                                      personalization=AppliedProfile(mood=applied.mood, weight=PROFILE_WEIGHT) if applied else None)
