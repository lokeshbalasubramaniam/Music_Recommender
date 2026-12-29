"""Dependency-free TF-IDF retrieval over a song metadata catalog."""

import math
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

from backend.catalog import DEFAULT_CATALOG, Track, load_catalog

# Catalog names remain importable here for existing CLI/library callers.
STOP_WORDS = set("""a an and are as at be by can could for from give i im in is it
its like me music my of on please recommend song songs some something that the
this to want with would you listening listen need feeling feel really very""".split())
ALIASES = {
    "cheerful": "happy", "joyful": "happy", "happiness": "happy",
    "upbeat": "energetic", "energy": "energetic", "energizing": "energetic",
    "chill": "calm", "relaxed": "calm", "relaxing": "calm", "relax": "calm",
    "peaceful": "calm", "soothing": "calm",
    "melancholy": "sad", "melancholic": "sad", "sadness": "sad",
    "heartbroken": "heartbreak", "breakup": "heartbreak",
    "studying": "study", "studies": "study", "concentration": "focus",
    "focused": "focus", "focusing": "focus", "working": "work",
    "workout": "exercise", "workouts": "exercise", "gym": "exercise",
    "running": "run", "jogging": "run", "dancing": "dance",
    "sleeping": "sleep", "bedtime": "sleep", "driving": "drive",
    "romance": "romantic", "romantically": "romantic",
    "meditating": "meditation", "rainy": "rain", "raining": "rain",
    "vocals": "sung", "vocal": "sung", "instrumentals": "instrumental",
}


def tokenize(text: str) -> List[str]:
    """Normalize Unicode, case and a small, explicit English synonym dictionary."""
    normalized = unicodedata.normalize("NFKD", text.casefold())
    normalized = "".join(c for c in normalized if not unicodedata.combining(c))
    words = re.findall(r"[^\W_]+", normalized, flags=re.UNICODE)
    return [ALIASES.get(word, word) for word in words if word not in STOP_WORDS]


def features(text: str) -> Counter:
    words = tokenize(text)
    return Counter(words + [a + " " + b for a, b in zip(words, words[1:])])


def _filter_value(value: Optional[str], name: str) -> Optional[str]:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("{} filter must be text or None".format(name))
    return value.strip().casefold() or None


@dataclass(frozen=True)
class Recommendation:
    track: Track
    score: float
    matched_terms: Tuple[str, ...]


class Recommender:
    def __init__(self, tracks: List[Track]):
        if not tracks:
            raise ValueError("Catalog must contain at least one track")
        self.tracks = tuple(tracks)
        counts = [features(track.document) for track in self.tracks]
        document_frequency = Counter(term for doc in counts for term in doc)
        self.idf = {term: math.log((1 + len(counts)) / (1 + frequency)) + 1
                    for term, frequency in document_frequency.items()}
        self.vectors = [self._vector(doc) for doc in counts]

    def _vector(self, counts: Counter) -> Dict[str, float]:
        weighted = {term: (1 + math.log(count)) * self.idf[term]
                    for term, count in counts.items() if term in self.idf}
        norm = math.sqrt(sum(value * value for value in weighted.values()))
        return {term: value / norm for term, value in weighted.items()} if norm else {}

    def recommend(self, query: str, limit: int = 8, *, genre: Optional[str] = None,
                  language: Optional[str] = None, vocals: Optional[str] = None
                  ) -> List[Recommendation]:
        if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 50:
            raise ValueError("Result count must be an integer between 1 and 50.")
        return self.rank(query, genre=genre, language=language, vocals=vocals)[:limit]

    def rank(self, query: str, *, genre: Optional[str] = None,
             language: Optional[str] = None, vocals: Optional[str] = None
             ) -> List[Recommendation]:
        """Rank the full catalog before applying an API result limit."""
        if not isinstance(query, str) or not query.strip():
            raise ValueError("Describe a mood, activity, artist or genre first.")
        if len(query) > 1000:
            raise ValueError("Keep your description within 1,000 characters.")
        genre = _filter_value(genre, "Genre")
        language = _filter_value(language, "Language")
        vocals = _filter_value(vocals, "Vocal style")
        if vocals is not None and vocals not in ("sung", "instrumental"):
            raise ValueError("Vocal style must be sung or instrumental.")
        query_vector = self._vector(features(query))
        matches = []
        for track, vector in zip(self.tracks, self.vectors):
            if any(wanted and actual.casefold() != wanted.casefold()
                   for actual, wanted in ((track.genre, genre), (track.language, language),
                                          (track.vocals, vocals))):
                continue
            contributions = {term: weight * vector.get(term, 0)
                             for term, weight in query_vector.items()}
            score = min(1.0, sum(contributions.values()))
            if score <= 0:
                continue
            terms = sorted((term for term, value in contributions.items()
                            if value > 0 and " " not in term),
                           key=lambda term: (-contributions[term], term))[:5]
            matches.append(Recommendation(track, score, tuple(terms)))
        return sorted(matches, key=lambda item: (-item.score, item.track.id))
