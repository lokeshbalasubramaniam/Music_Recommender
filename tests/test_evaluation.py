import json
from pathlib import Path

import pytest

from evaluation.evaluate import ranking_metrics
from backend.catalog import load_catalog


def test_known_ranking_metrics():
    result = ranking_metrics(["a", "b", "c", "d", "e"], {"a", "b", "c", "d", "e"})
    assert result["precision_at_5"] == 1 and result["ndcg_at_5"] == 1
    result = ranking_metrics(["x", "a"], {"a"})
    assert result["precision_at_5"] == 0.2
    assert result["ndcg_at_5"] == pytest.approx(1 / 1.584962500721156)


def test_pilot_judgments_reference_existing_tracks():
    data = json.loads((Path(__file__).parents[1] / "evaluation" / "queries.json").read_text())
    ids = {track.id for track in load_catalog()}
    assert len(data["queries"]) == 20
    assert all(set(case["relevant"]) <= ids for case in data["queries"])
