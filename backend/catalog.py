"""Song records and strict CSV validation, using only the Python standard library."""

import csv
import unicodedata
from collections import Counter
from dataclasses import dataclass, fields
from pathlib import Path
from typing import List


DEFAULT_CATALOG = Path(__file__).resolve().parents[1] / "data" / "songs.csv"
LANGUAGES = ("English", "Hindi", "Tamil", "Telugu", "None")
_LANGUAGE_NAMES = {language.casefold(): language for language in LANGUAGES}


class CatalogError(ValueError):
    """A malformed catalog, with its source path and row when available."""


@dataclass(frozen=True)
class Track:
    id: str
    title: str
    artist: str
    genre: str
    language: str
    vocals: str
    moods: str
    activities: str
    description: str

    @property
    def document(self) -> str:
        """Existing baseline representation with extra weight for mood/activity."""
        return " ".join((self.title, self.artist, self.genre, self.language,
                         self.vocals, self.moods, self.moods,
                         self.activities, self.activities, self.description))


CATALOG_COLUMNS = tuple(field.name for field in fields(Track))


def _identity(value: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def _read_tracks(reader, source: Path) -> List[Track]:
    def invalid(message, line=None):
        location = str(source) + (":{}".format(line) if line is not None else "")
        return CatalogError("{}: {}".format(location, message))

    header = next(reader, None)
    if header is None:
        raise invalid("Catalog is empty; a header and at least one track are required")
    names = [name.strip().casefold() for name in header]
    if not names or any(not name for name in names):
        raise invalid("Catalog columns must have non-empty names", reader.line_num)
    duplicate_columns = sorted(name for name, count in Counter(names).items() if count > 1)
    if duplicate_columns:
        raise invalid("Duplicate catalog columns: " + ", ".join(duplicate_columns), reader.line_num)
    missing = set(CATALOG_COLUMNS) - set(names)
    if missing:
        raise invalid("Catalog is missing columns: " + ", ".join(sorted(missing)), reader.line_num)

    tracks = []
    seen_ids = {}
    seen_songs = {}
    for row in reader:
        if not row:
            continue
        line = reader.line_num
        if len(row) != len(names):
            raise invalid("Expected {} CSV values, got {}".format(len(names), len(row)), line)
        record = dict(zip(names, row))
        values = {name: record[name].strip() for name in CATALOG_COLUMNS}
        empty = [name for name, value in values.items() if not value]
        if empty:
            raise invalid("Empty required fields: " + ", ".join(empty), line)
        values["vocals"] = values["vocals"].casefold()
        if values["vocals"] not in ("sung", "instrumental"):
            raise invalid("vocals must be sung or instrumental", line)
        language = _LANGUAGE_NAMES.get(values["language"].casefold())
        if language is None:
            raise invalid("Unsupported language {!r}; use one of: {}".format(
                values["language"], ", ".join(LANGUAGES)), line)
        values["language"] = language
        if values["vocals"] == "instrumental" and language != "None":
            raise invalid("Instrumental tracks must use language 'None', which describes no sung language", line)
        if values["id"] in seen_ids:
            raise invalid("Duplicate track id {!r}; first used on line {}".format(
                values["id"], seen_ids[values["id"]]), line)
        identity = (_identity(values["title"]), _identity(values["artist"]))
        if identity in seen_songs:
            raise invalid("Duplicate title/artist pair; first used on line {}".format(seen_songs[identity]), line)
        seen_ids[values["id"]] = line
        seen_songs[identity] = line
        tracks.append(Track(**values))
    if not tracks:
        raise invalid("Catalog must contain at least one track")
    return tracks


def load_catalog(path: Path = DEFAULT_CATALOG) -> List[Track]:
    """Load UTF-8 CSV, rejecting ambiguous headers, rows, and assignments.

    Extra named columns are allowed for provenance but are not model input.
    Genre labels are open; language labels use the project's declared vocabulary.
    IDs remain strings, preserving leading zeros.
    """
    source = Path(path)
    with source.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.reader(handle, strict=True)
        try:
            return _read_tracks(reader, source)
        except csv.Error as exc:
            raise CatalogError("{}:{}: Invalid CSV: {}".format(source, max(reader.line_num, 1), exc)) from exc
        except UnicodeError as exc:
            raise CatalogError("{}: Catalog must be UTF-8 encoded".format(source)) from exc
