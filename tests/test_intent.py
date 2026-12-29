import asyncio
import json

import httpx
import pytest
from fastapi.testclient import TestClient
from langchain_ollama import ChatOllama

from backend.config import Settings
from backend.intent import IntentExtractor, IntentUnavailable, build_intent_chain
from backend.main import create_app
from backend.models import Preferences
from backend.pipeline import MusicPipeline


GENRES = ["Ambient", "Jazz", "Rock", "Indie Rock", "Pop", "Folk", "Hip Hop"]
LANGUAGES = ["English", "Hindi", "Tamil", "Telugu", "None"]


class Runner:
    def __init__(self, result=None, error=None):
        self.result = result if result is not None else Preferences()
        self.error = error
        self.queries = []

    async def ainvoke(self, payload):
        self.queries.append(payload)
        if self.error:
            raise self.error
        return self.result


def intent(runner=None, **settings):
    return IntentExtractor(Settings(**settings), genres=GENRES, languages=LANGUAGES,
                           runner=runner if runner is not None else Runner())


@pytest.mark.parametrize("query, expected", [
    ("calm music for studying without vocals", {"vocals": "instrumental"}),
    ("without any singing", {"vocals": "instrumental"}),
    ("no lyrics", {"vocals": "instrumental"}),
    ("avoid vocals", {"vocals": "instrumental"}),
    ("I don't want vocals", {"vocals": "instrumental"}),
    ("I don’t want vocals", {"vocals": "instrumental"}),
    ("instrumental songs", {"vocals": "instrumental"}),
    ("no instrumentals", {"vocals": "sung"}),
    ("without instrumental music", {"vocals": "sung"}),
    ("with vocals", {"vocals": "sung"}),
    ("vocal songs", {"vocals": "sung"}),
    ("I want vocals", {"vocals": "sung"}),
    ("include singing", {"vocals": "sung"}),
    ("with female vocals", {"vocals": "sung"}),
    ("vocals please", {"vocals": "sung"}),
    ("instrumentals are optional", {"vocals": None}),
    ("vocals are optional", {"vocals": None}),
    ("calm music for study", {"vocals": None}),
    ("Tamil romantic songs", {"language": "Tamil"}),
    ("jazz without singing", {"genre": "Jazz", "vocals": "instrumental"}),
    ("happy music, no Hindi or rock", {"excluded_genres": ["Rock"], "excluded_languages": ["Hindi"]}),
    ("no rock with Tamil songs", {"language": "Tamil", "excluded_genres": ["Rock"], "excluded_languages": []}),
    ("no vocals with Tamil songs", {"language": "Tamil", "vocals": "instrumental", "excluded_languages": []}),
    ("no rock, Tamil songs", {"language": "Tamil", "excluded_genres": ["Rock"]}),
    ("I don't want rock but jazz songs", {"genre": "Jazz", "excluded_genres": ["Rock"]}),
    ("do not include any rock", {"genre": None, "excluded_genres": ["Rock"]}),
    ("avoid Hindi or rock with vocals", {"vocals": "sung", "excluded_genres": ["Rock"], "excluded_languages": ["Hindi"]}),
    ("no indie rock", {"genre": None, "excluded_genres": ["Indie Rock"]}),
    ("no hip-hop", {"excluded_genres": ["Hip Hop"]}),
])
def test_common_explicit_preferences_and_negation(query, expected):
    result = intent().ground(query, Preferences())
    for name, value in expected.items():
        assert getattr(result, name) == value


def test_invented_filters_and_exclusions_are_removed_without_mutating_model_output():
    parsed = Preferences(genre="Rock", language="Hindi", vocals="sung", artist="Adele",
                         excluded_genres=["Pop", "Hip Hop"], excluded_languages=["Tamil"])
    before = parsed.model_dump()
    result = intent().ground("calm music for studying without vocals", parsed)
    assert result.genre is result.language is result.artist is None
    assert result.vocals == "instrumental"
    assert result.excluded_genres == result.excluded_languages == []
    assert parsed.model_dump() == before


def test_specific_excluded_genre_does_not_turn_into_positive_or_broader_genre():
    result = intent().ground("no indie rock", Preferences(genre="Rock", excluded_genres=["Indie Rock", "Rock"]))
    assert result.genre is None
    assert result.excluded_genres == ["Indie Rock"]


def test_unstated_moods_and_activities_are_removed_but_known_synonyms_are_preserved():
    result = intent().ground("peaceful music for studying", Preferences(
        moods=["calm", "sad"], activities=["study", "driving"]))
    assert result.moods == ["calm"]
    assert result.activities == ["study"]
    result = intent().ground("songs similar to Adele", Preferences(
        moods=["soulful", "emotional"], activities=["relaxing", "driving"]))
    assert result.moods == result.activities == []


def test_negated_mood_is_not_retained_as_a_positive_tag():
    result = intent().ground("not sad, happy music", Preferences(moods=["sad", "happy"]))
    assert result.moods == ["happy"]


@pytest.mark.parametrize("query, requested", [
    ("songs by Adele", True), ("Adele songs", True), ("play Adele", True),
    ("songs similar to Adele", False), ("songs like Adele", False),
    ("music in the style of Adele", False), ("I feel like Adele today", False),
])
def test_artist_filters_require_a_direct_artist_request(query, requested):
    result = intent().ground(query, Preferences(artist="Adele"))
    assert result.artist == ("Adele" if requested else None)


def test_unicode_and_catalog_casing_are_canonicalized():
    extractor = intent()
    result = extractor.ground("JAZZ songs in TAMIL", Preferences(genre="jazz", language="tamil"))
    assert result.genre == "Jazz" and result.language == "Tamil"
    result = extractor.ground("songs by Ólafur Arnalds", Preferences(artist="Olafur Arnalds"))
    assert result.artist == "Olafur Arnalds"


def test_explicit_unknown_genre_and_language_are_not_replaced_with_catalog_labels():
    result = intent().ground("Korean Metal songs", Preferences(genre="Metal", language="Korean"))
    assert result.genre == "Metal" and result.language == "Korean"
    result = intent().ground("no Korean songs", Preferences(language="Korean", excluded_languages=["Korean"]))
    assert result.language is None and result.excluded_languages == ["korean"]


def test_output_schema_normalizes_tags_and_returns_all_preference_fields():
    runner = Runner({"moods": [" Calm ", "calm"], "activities": ["Study"],
                     "genre": " Jazz ", "language": None, "vocals": "instrumental", "artist": None,
                     "excluded_genres": [], "excluded_languages": []})
    result = asyncio.run(intent(runner).extract("calm jazz for study without vocals"))
    assert result.moods == ["calm"] and result.activities == ["study"]
    assert result.genre == "Jazz" and result.vocals == "instrumental"
    assert runner.queries == [{"query": "calm jazz for study without vocals"}]


@pytest.mark.parametrize("output", [None, {"unexpected": "value"}, {"vocals": "sometimes"},
                                       {"moods": ["x" * 61]}, {"activities": ["study"] * 9}])
def test_invalid_model_results_fail_explicitly(output):
    runner = Runner()
    runner.result = output
    with pytest.raises(IntentUnavailable, match="invalid musical preferences"):
        asyncio.run(intent(runner).extract("calm songs"))


def test_unavailable_model_error_has_setup_guidance_without_leaking_response_contents():
    runner = Runner(error=ConnectionError("raw request or private model response"))
    with pytest.raises(IntentUnavailable) as caught:
        asyncio.run(intent(runner).extract("calm songs"))
    message = str(caught.value)
    assert "Start Ollama" in message and "ollama pull llama3.2:3b" in message
    assert "TF-IDF baseline" in message and "private" not in message


def test_extraction_timeout_cancels_the_pending_model_request():
    class SlowRunner:
        cancelled = False

        async def ainvoke(self, payload):
            try:
                await asyncio.Event().wait()
            finally:
                self.cancelled = True

    runner = SlowRunner()
    with pytest.raises(IntentUnavailable, match="timed out"):
        asyncio.run(intent(runner, inference_timeout=0.01).extract("calm songs"))
    assert runner.cancelled


def test_real_langchain_ollama_serialization_parsing_and_grounding_with_mocked_http():
    requests = []

    def handler(request):
        requests.append(json.loads(request.content))
        body = {"model": "llama3.2:3b", "message": {"role": "assistant", "content": json.dumps({
            "moods": ["romantic"], "language": "Tamil", "excluded_genres": ["Rock", "Pop"]})}, "done": True}
        return httpx.Response(200, content=json.dumps(body) + "\n", headers={"content-type": "application/x-ndjson"})

    settings = Settings()
    model = ChatOllama(model=settings.ollama_chat_model, temperature=0, num_predict=300,
                       async_client_kwargs={"transport": httpx.MockTransport(handler)})
    chain = build_intent_chain(settings, GENRES, LANGUAGES, model=model)
    extractor = IntentExtractor(settings, genres=GENRES, languages=LANGUAGES, runner=chain)
    result = asyncio.run(extractor.extract("Tamil romantic songs, no rock"))
    assert result.language == "Tamil" and result.moods == ["romantic"]
    assert result.excluded_genres == ["Rock"]
    payload = requests[0]
    assert payload["format"]["additionalProperties"] is False
    assert payload["format"]["properties"]["vocals"]
    assert payload["options"]["temperature"] == 0
    assert payload["messages"][1] == {"role": "user", "content": "Tamil romantic songs, no rock"}
    assert "Canonical genres in this catalog: Ambient" in payload["messages"][0]["content"]


def test_malformed_chat_json_fails_through_the_real_chain_parser():
    def handler(request):
        return httpx.Response(200, json={"model": "llama3.2:3b", "message": {"role": "assistant", "content": "not JSON"}, "done": True})

    settings = Settings()
    model = ChatOllama(model=settings.ollama_chat_model, async_client_kwargs={"transport": httpx.MockTransport(handler)})
    extractor = IntentExtractor(settings, genres=GENRES, languages=LANGUAGES,
                                runner=build_intent_chain(settings, GENRES, LANGUAGES, model=model))
    with pytest.raises(IntentUnavailable, match="invalid musical preferences"):
        asyncio.run(extractor.extract("calm music"))


def test_invalid_output_becomes_actionable_api_503_without_baseline_fallback(tmp_path):
    pipeline = MusicPipeline(Settings(embedding_cache_dir=tmp_path), extractor=Runner({"vocals": "invalid"}))
    with TestClient(create_app(pipeline.settings, pipeline)) as client:
        response = client.post("/api/recommend", json={"query": "calm music", "mode": "smart"})
        assert response.status_code == 503
        assert "invalid musical preferences" in response.json()["detail"]
