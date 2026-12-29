"""Run: python -m evaluation.evaluate --mode baseline --output evaluation/results.json"""

import argparse
import asyncio
import json
import math
import statistics
import time
from pathlib import Path

from backend.config import Settings
from backend.models import RecommendationRequest
from backend.pipeline import ModelUnavailable, MusicPipeline


def ranking_metrics(predicted: list[str], relevant: set[str], k: int = 5) -> dict:
    hits = [int(track in relevant) for track in predicted[:k]]
    dcg = sum(hit / math.log2(index + 2) for index, hit in enumerate(hits))
    ideal = sum(1 / math.log2(index + 2) for index in range(min(k, len(relevant))))
    return {"precision_at_5": sum(hits) / k, "ndcg_at_5": dcg / ideal if ideal else 0.0}


async def evaluate(mode: str) -> dict:
    data = json.loads(Path(__file__).with_name("queries.json").read_text())
    pipeline = MusicPipeline(Settings())
    modes = ["baseline", "semantic", "smart"] if mode == "all" else [mode]
    output = {"provenance": data["provenance"], "catalog_size": len(pipeline.tracks), "modes": {}}
    for selected in modes:
        rows = []
        index_ms = 0.0
        try:
            if selected != "baseline":
                start = time.perf_counter()
                await pipeline.ensure_embeddings()
                index_ms = (time.perf_counter() - start) * 1000
            for case in data["queries"]:
                result = await pipeline.recommend(RecommendationRequest(query=case["query"], mode=selected, limit=5))
                ids = [song.id for song in result.songs]
                rows.append({"id": case["id"], "query": case["query"], "returned_ids": ids,
                             **ranking_metrics(ids, set(case["relevant"])),
                             "elapsed_ms": result.elapsed_ms, "preferences": result.preferences.model_dump()})
            output["modes"][selected] = {
                "index_load_or_build_ms": round(index_ms, 2), "queries": len(rows),
                "mean_precision_at_5": round(statistics.mean(row["precision_at_5"] for row in rows), 4),
                "mean_ndcg_at_5": round(statistics.mean(row["ndcg_at_5"] for row in rows), 4),
                "median_request_ms": round(statistics.median(row["elapsed_ms"] for row in rows), 2),
                "details": rows,
            }
        except (ModelUnavailable, OSError, ValueError) as exc:
            output["modes"][selected] = {"error": str(exc), "completed_queries": len(rows)}
    return output


def main():
    parser = argparse.ArgumentParser(description="Compare ranking methods on subjective pilot labels")
    parser.add_argument("--mode", choices=("baseline", "semantic", "smart", "all"), default="baseline")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    result = asyncio.run(evaluate(args.mode))
    encoded = json.dumps(result, indent=2, ensure_ascii=False)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(encoded + "\n", encoding="utf-8")
    print(json.dumps({**result, "modes": {name: {k: v for k, v in values.items() if k != "details"}
                                        for name, values in result["modes"].items()}}, indent=2))


if __name__ == "__main__":
    main()
