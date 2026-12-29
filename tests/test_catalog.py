import csv
import unicodedata
from dataclasses import asdict

import pytest

from backend.catalog import CATALOG_COLUMNS, CatalogError, Track, load_catalog


def row(**changes):
    record = dict(id="001", title="A quiet piece", artist="Example Artist", genre="Classical",
                  language="None", vocals="instrumental", moods="calm reflective",
                  activities="study reading", description="Gentle piano for an evening of reading")
    return {**record, **changes}


def write_catalog(tmp_path, rows, columns=CATALOG_COLUMNS):
    path = tmp_path / "songs.csv"
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(columns)
        for record in rows:
            writer.writerow([record.get(name, "") for name in columns])
    return path


def test_shipped_catalog_has_stable_ids_and_consistent_language_vocal_assignments():
    tracks = load_catalog()
    assert len(tracks) == len({track.id for track in tracks}) == 100
    assert tracks[0].id == "001"
    instrumentals = [track for track in tracks if track.vocals == "instrumental"]
    assert len(instrumentals) == 15
    assert all(track.language == "None" for track in instrumentals)
    for track_id in ("014", "049"):
        wordless = next(track for track in tracks if track.id == track_id)
        assert wordless.vocals == "sung" and wordless.language == "None"


def test_bom_unicode_quoted_commas_multiline_text_and_reordered_columns(tmp_path):
    path = tmp_path / "songs.csv"
    columns = list(reversed(CATALOG_COLUMNS)) + ["annotation_source"]
    record = row(title="Rêverie, No. 1", artist="Frédéric Example", language=" none ",
                 vocals=" INSTRUMENTAL ", description="Gentle, flowing piano\nfor reading",
                 annotation_source="independent demo tags")
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow([" " + name.upper() + " " for name in columns])
        writer.writerow([record[name] for name in columns])
    track = load_catalog(path)[0]
    assert track.title == "Rêverie, No. 1" and track.artist == "Frédéric Example"
    assert track.description == "Gentle, flowing piano\nfor reading"
    assert track.language == "None" and track.vocals == "instrumental"
    assert "annotation_source" not in asdict(track)
    assert "independent demo tags" not in track.document


def test_missing_columns_name_the_source_and_the_missing_field(tmp_path):
    path = write_catalog(tmp_path, [], columns=CATALOG_COLUMNS[:-1])
    with pytest.raises(CatalogError, match="missing columns: description") as exc:
        load_catalog(path)
    assert str(path) in str(exc.value)


@pytest.mark.parametrize("extra", ["TITLE", ""])
def test_duplicate_or_unnamed_headers_are_not_silently_accepted(tmp_path, extra):
    path = write_catalog(tmp_path, [], columns=(*CATALOG_COLUMNS, extra))
    with pytest.raises(CatalogError, match="Duplicate catalog columns|non-empty names"):
        load_catalog(path)


def test_duplicate_ids_identify_both_rows(tmp_path):
    path = write_catalog(tmp_path, [row(), row(title="A different piece")])
    with pytest.raises(CatalogError, match="Duplicate track id") as exc:
        load_catalog(path)
    assert ":3:" in str(exc.value) and "line 2" in str(exc.value)


def test_duplicate_song_identity_handles_case_whitespace_and_unicode_equivalence(tmp_path):
    path = write_catalog(tmp_path, [row(title="Rêverie", artist="The Example"),
                                   row(id="002", title=unicodedata.normalize("NFD", "RÊVERIE"), artist=" the   example ")])
    with pytest.raises(CatalogError, match="Duplicate title/artist pair"):
        load_catalog(path)


def test_same_title_by_different_artists_is_allowed(tmp_path):
    path = write_catalog(tmp_path, [row(), row(id="002", artist="Another Artist")])
    assert len(load_catalog(path)) == 2


@pytest.mark.parametrize("changes,expected", [
    ({"title": "  "}, "Empty required fields: title"),
    ({"vocals": "unknown"}, "vocals must be sung or instrumental"),
    ({"language": "Engilsh"}, "Unsupported language"),
    ({"language": "Tamil", "vocals": "instrumental"}, "Instrumental tracks must use language 'None'"),
])
def test_incomplete_or_conflicting_metadata_fails_with_a_row_number(tmp_path, changes, expected):
    path = write_catalog(tmp_path, [row(**changes)])
    with pytest.raises(CatalogError, match=expected) as exc:
        load_catalog(path)
    assert ":2:" in str(exc.value)


@pytest.mark.parametrize("difference", [-1, 1])
def test_short_or_overfull_records_do_not_shift_columns(tmp_path, difference):
    path = write_catalog(tmp_path, [])
    values = [row()[name] for name in CATALOG_COLUMNS]
    values = values[:-1] if difference < 0 else values + ["unexpected"]
    with path.open("a", newline="") as handle:
        csv.writer(handle).writerow(values)
    with pytest.raises(CatalogError, match="Expected 9 CSV values"):
        load_catalog(path)


@pytest.mark.parametrize("content", ["", ",".join(CATALOG_COLUMNS) + "\n\n"])
def test_empty_catalog_cannot_create_an_empty_index(tmp_path, content):
    path = tmp_path / "empty.csv"
    path.write_text(content)
    with pytest.raises(CatalogError, match="empty|at least one track"):
        load_catalog(path)


def test_unclosed_csv_quotes_have_a_clear_parser_error(tmp_path):
    path = tmp_path / "broken.csv"
    path.write_text(",".join(CATALOG_COLUMNS) + '\n001,"unclosed title\n')
    with pytest.raises(CatalogError, match="Invalid CSV") as exc:
        load_catalog(path)
    assert str(path) in str(exc.value)


def test_invalid_text_encoding_has_a_catalog_error(tmp_path):
    path = tmp_path / "wrong-encoding.csv"
    path.write_bytes(b"\xff\xfeinvalid")
    with pytest.raises(CatalogError, match="UTF-8"):
        load_catalog(path)
