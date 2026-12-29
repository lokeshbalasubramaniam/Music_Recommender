# Catalog provenance

`songs.csv` is a small demonstration catalog assembled with AI assistance in this project. Its genre, mood, activity, vocal, and description annotations are illustrative and have not been independently validated by listeners. It is not a published research dataset or human-labelled ground truth.

Titles and artists identify songs or compositions rather than a unique Spotify release. The descriptions were written for this project; no lyrics, audio, or Spotify API response was used to generate them. Spotify identity matching is a separate step.

Required columns:

| Field | Meaning |
| --- | --- |
| `id` | Stable unique string identifier; leading zeros are preserved |
| `title`, `artist` | Song identity used for Spotify matching |
| `genre` | A single catalog genre, used as a hard filter |
| `language` | English, Hindi, Tamil, Telugu, or the literal string `None` for no assigned sung language |
| `vocals` | `instrumental` or `sung`; wordless vocal samples count as vocals |
| `moods`, `activities` | Space-separated subjective tags |
| `description` | Original short description used for retrieval |

## Current catalog review

The 100 entries have unique IDs and unique normalized title/artist pairs. Their language labels are:

| Label | Tracks |
| --- | ---: |
| English | 71 |
| Hindi | 5 |
| Tamil | 5 |
| Telugu | 2 |
| None | 17 |

There are **15 instrumental** and **85 vocal** entries. All instrumental entries have language `None`. Two further entries have no assigned language but contain wordless vocals: **014, Intro** and **049, Sunset Lover**. No assigned language does not itself imply instrumental audio.

During this review, `Intro` was changed from instrumental to vocal to follow the project's definition that wordless vocal material counts as vocals. A contemporaneous [album review](https://beatsperminute.com/album-review-the-xx-xx/) describes its non-lyrical vocal sounds; this is a conservative annotation correction, not the output of an audio-analysis system. `Sunset Lover` was already marked vocal because its original description identifies a processed vocal sample.

These checks establish structural consistency of the demo annotations, not recording-level acoustic or language accuracy. The catalog is English-heavy and is not representative of Spotify's catalog. Some entries identify compositions without a recording version; automatic Spotify matching may therefore leave them unmatched.

## Loading and extending the CSV

`backend/catalog.py` owns the `Track` record, `load_catalog`, and `CatalogError`. It uses only the Python standard library, so the catalog and TF-IDF CLI work without FastAPI, LangChain, Ollama, or Spotify credentials.

- Save as UTF-8; an optional BOM, correctly quoted commas, and multiline quoted descriptions are supported.
- Headers are trimmed and matched case-insensitively. All nine required columns must appear once. Blank or duplicate header names are rejected. Additional named annotation/provenance columns are accepted but are not included in model input.
- Every record must have the same number of columns as the header. All required cells must be non-empty. Physically blank lines are ignored.
- IDs remain strings. Duplicate IDs, or duplicate title/artist pairs after Unicode normalization, case folding, and whitespace normalization, are rejected. Covers by different artists are allowed. Distinct versions need distinct title labels in this small schema.
- Language and vocal labels are normalized to their canonical forms. Unsupported language labels are rejected rather than silently creating new filter options. To add a language, deliberately extend `LANGUAGES` in `backend/catalog.py` and review its annotations and related prompt support.
- `vocals=instrumental` requires `language=None`. `vocals=sung` with `language=None` is allowed for wordless sampled vocals. Genres and mood/activity tags are open text labels.
- Malformed CSV, missing columns, and conflicting assignments produce `CatalogError` messages identifying the source file and, where available, its physical line number. File access errors remain ordinary filesystem errors.

When extending the catalog, review metadata and write descriptions independently of Spotify responses. Collect relevance judgments separately after freezing the system for a final evaluation.
