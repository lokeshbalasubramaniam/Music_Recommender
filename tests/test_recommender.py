import json
import math
import subprocess
import sys
from dataclasses import replace
from pathlib import Path

import pytest

from backend.catalog import Track, load_catalog
from recommender import Recommender


ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="module")
def engine():
    return Recommender(load_catalog())


def track(**changes):
    values = dict(id="001", title="raretoken", artist="Example Artist", genre="Ambient",
                  language="None", vocals="instrumental", moods="calm",
                  activities="study", description="quiet textures")
    return Track(**{**values, **changes})


def test_exact_title_and_unicode_normalization(engine):
    assert engine.recommend("Munbe Vaa")[0].track.id == "042"
    assert engine.recommend("ÓLAFUR ARNALDS")[0].track.id == "003"


@pytest.mark.parametrize("query", ["xzyqblorg", "the and some music please", "!!!"])
def test_unknown_stopword_only_and_punctuation_queries_return_no_invented_matches(engine, query):
    assert engine.recommend(query) == []


def test_document_frequency_and_cosine_properties():
    first = track()
    engine = Recommender([first, track(id="002", title="otherword")])
    assert engine.idf["raretoken"] == pytest.approx(math.log(3 / 2) + 1)
    assert engine.idf["calm"] == 1
    result = engine.recommend(first.document)
    assert result[0].track == first
    assert result[0].score == pytest.approx(1)
    assert all(0 <= match.score <= 1 for match in result)


def test_score_ties_are_resolved_by_id_independently_of_input_order():
    first = track(id="a")
    second = replace(first, id="b")
    left = Recommender([second, first]).recommend("calm")
    right = Recommender([first, second]).recommend("calm")
    assert [result.track.id for result in left] == ["a", "b"]
    assert left == right


def test_filters_are_combined_and_case_insensitive(engine):
    matches = engine.recommend("jazz dinner", genre=" JAZZ ", language=" none ", vocals=" INSTRUMENTAL ")
    assert {result.track.id for result in matches} == {"008", "009"}
    matches = engine.recommend("romantic", language=" Tamil ", vocals=" SUNG ")
    assert {result.track.id for result in matches} == {"042", "043", "045"}


def test_unknown_or_conflicting_filters_are_not_relaxed(engine):
    assert engine.recommend("calm", genre="Unlisted genre") == []
    assert engine.recommend("calm", language="Tamil", vocals="instrumental") == []
    assert engine.recommend("calm", language="French") == []


def test_wordless_vocals_are_not_returned_as_instrumental_only(engine):
    assert engine.recommend("Intro The xx")[0].track.id == "014"
    assert all(result.track.id not in {"014", "049"} for result in engine.rank("Intro Sunset Lover", vocals="instrumental"))


def test_filters_are_applied_before_the_result_limit():
    engine = Recommender([track(), track(id="002", title="a new title", genre="Classical")])
    result = engine.recommend("raretoken quiet", genre="Classical", limit=1)
    assert len(result) == 1 and result[0].track.id == "002"


def test_blank_filter_means_no_explicit_preference(engine):
    assert engine.recommend("calm", genre="  ", language="", vocals="") == engine.recommend("calm")


@pytest.mark.parametrize("value", [0, 51, True, "5"])
def test_invalid_limits_fail_clearly(engine, value):
    with pytest.raises(ValueError, match="integer between 1 and 50"):
        engine.recommend("calm", limit=value)


@pytest.mark.parametrize("filters", [{"genre": 123}, {"language": False}, {"vocals": ["sung"]}, {"vocals": "whispered"}])
def test_invalid_filter_types_or_vocal_styles_fail_clearly(engine, filters):
    with pytest.raises(ValueError, match="filter must be text|Vocal style must"):
        engine.recommend("calm", **filters)


def test_cli_baseline_works_without_site_packages_or_models():
    result = subprocess.run([sys.executable, "-S", str(ROOT / "recommend.py"), "romantic",
                             "--language", "Tamil", "--vocals", "sung", "--json"],
                            cwd=ROOT, capture_output=True, text=True, check=True)
    songs = json.loads(result.stdout)
    assert songs and {song["id"] for song in songs} == {"042", "043", "045"}
    assert all(song["language"] == "Tamil" for song in songs)


def test_cli_catalog_errors_show_the_source_without_a_traceback(tmp_path):
    path = tmp_path / "invalid.csv"
    path.write_text("id,title\n001,Example\n")
    result = subprocess.run([sys.executable, "-S", str(ROOT / "recommend.py"), "calm", "--catalog", str(path)],
                            cwd=ROOT, capture_output=True, text=True)
    assert result.returncode == 2
    assert "missing columns" in result.stderr and str(path) in result.stderr
    assert "Traceback" not in result.stderr
