"""Command-line entry point. Run python3 recommend.py --help."""

import argparse
import json
from pathlib import Path

from backend.catalog import DEFAULT_CATALOG, load_catalog
from recommender import Recommender


def main() -> None:
    parser = argparse.ArgumentParser(description="Find songs from a natural-language description.")
    parser.add_argument("query", help='For example: "calm instrumental music for studying"')
    parser.add_argument("--catalog", type=Path, default=DEFAULT_CATALOG)
    parser.add_argument("--limit", type=int, default=8)
    parser.add_argument("--genre", help="Exact genre filter, for example Ambient")
    parser.add_argument("--language", help="Exact language filter, for example Tamil")
    parser.add_argument("--vocals", choices=("instrumental", "sung"))
    parser.add_argument("--json", action="store_true", help="Output machine-readable results")
    args = parser.parse_args()
    try:
        engine = Recommender(load_catalog(args.catalog))
        results = engine.recommend(args.query, args.limit, genre=args.genre,
                                   language=args.language, vocals=args.vocals)
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
    if args.json:
        print(json.dumps([{"id": result.track.id, "title": result.track.title,
                           "artist": result.track.artist, "genre": result.track.genre,
                           "language": result.track.language, "score": round(result.score, 6),
                           "matched_terms": result.matched_terms} for result in results],
                         ensure_ascii=False, indent=2))
        return
    if not results:
        print("No matching songs. Try a mood, artist or genre, or loosen the filters.")
        return
    for index, result in enumerate(results, 1):
        print("{}. {} — {}".format(index, result.track.title, result.track.artist))
        print("   {} · {} · similarity {:.3f} · matched: {}".format(
            result.track.genre, result.track.language, result.score,
            ", ".join(result.matched_terms)))


if __name__ == "__main__":
    main()
