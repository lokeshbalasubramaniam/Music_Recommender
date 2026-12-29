# Resonance

A college portfolio music recommender built with **React, TypeScript, FastAPI, LangChain, local Ollama models, and Spotify Web API**.

Describe a mood or activity, get recommendations from 100 tracks with AI-assisted demonstration tags, collect a mix, and optionally save a private Spotify playlist. Spotify connection is optional for recommendations. [Catalog provenance and validation](data/README.md) explains the annotations and their limits.

## Run this checkout

The local Python environment, Node tools, frontend build, and two Ollama models have been prepared in this workspace. Start the Ollama app/service, then run:

```sh
./run.sh
```

Open **http://127.0.0.1:8000/**. Use **TF-IDF baseline** if Ollama is unavailable. API documentation is at **http://127.0.0.1:8000/docs**.

## Fresh installation

Requirements: Python 3.12, Node.js 22+, and [Ollama](https://ollama.com/download). The local LLM has no per-request API charge. Downloads, computation, and an internet connection for Spotify are still required.

```sh
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.lock
cd frontend
npm ci
cd ..
python3 build.py
ollama pull llama3.2:3b
ollama pull all-minilm
./run.sh
```

The default model downloads are approximately 2 GB and 46 MB. Ollama serves both the chat model and MiniLM sentence embeddings, so the app does not also need a separate PyTorch model runtime.

Optional configuration:

```sh
cp .env.example .env
```

`.env`, `.venv`, downloaded tools, embeddings, and model test responses are ignored by Git. Never commit Spotify tokens or client secrets. The Spotify client ID is a public identifier; this app does not require a client secret.

## Spotify setup

1. Create an app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard).
2. Add the exact redirect URI **http://127.0.0.1:8000/**, including its trailing slash. Use the same address to open Resonance.
3. For Development Mode, ensure the app owner has Spotify Premium and add test users to the app allowlist. Spotify currently limits new development apps to five users. See the [development-mode requirements](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide).
4. Select **Connect Spotify** and enter the public client ID. Alternatively set `SPOTIFY_CLIENT_ID` in `.env` and restart the backend.
5. Authorize `playlist-modify-private`. The app uses Authorization Code with PKCE and checks OAuth state in the browser. Code exchange and token refresh go through the same-origin `POST /api/spotify/token` route; the backend forwards them only to Spotify's fixed HTTPS token endpoint, without a client secret. Tokens remain in tab-scoped session storage and are not persisted by the backend.
6. Add tracks to **Your mix**, select **Save playlist to Spotify**, review matched and unmatched songs, and explicitly create the private playlist.

Recommendations are matched conservatively by title and artist. Unmatched tracks are listed and excluded from playlist saving; you can find and add them through Spotify search. Partial playlist saves retain the created playlist ID. Retrying replaces that playlist's items with the intended snapshot rather than creating another playlist or duplicating songs.

The integration uses current development-mode routes: `GET /search` with at most 10 results per page, `POST /me/playlists`, and `PUT /playlists/{id}/items`. Listening uses Spotify links or its embed; full playback is controlled by Spotify. The application does not use the restricted Recommendations or Audio Features endpoints.

Spotify authentication and playlist operations require your real developer app/account. Automated tests mock Spotify; no live playlist has been created during development.

If sign-in fails after returning from Spotify:

- After installing an update, stop the running app with **Ctrl+C**, restart `./run.sh`, refresh **http://127.0.0.1:8000/**, and start a fresh Spotify connection. An old running server does not have the new token route.
- An expired or already-used login code requires a new connection; refreshing an old callback cannot reuse that code.
- The app now distinguishes a stopped local server, a browser request failure, an upstream timeout, an invalid client ID, and a Spotify authorization rejection. Backend token responses are marked `no-store` and errors do not echo codes or tokens.
- The Spotify client explicitly calls browser-native `fetch` with the global receiver. Calling a stored `fetch` as a client method can throw `Illegal invocation` before any network request; a regression test checks this browser-specific requirement for sign-in and search.

## Mood profiles

Open **Mood profiles** in the sidebar, or select **Set up a mood profile** in Discover.

1. Choose a mood: Calm, Happy, Focused, Energetic, Melancholic, or Romantic.
2. Connect Spotify and search by song or artist. Select three different songs that represent that mood for you. Use **Load more songs** to continue a search, and **Open Spotify** to check a song.
3. Optionally write up to 500 characters about what connects those songs for you.
4. Select **Save [mood] profile**. Refresh and return to Mood profiles to check that the songs and notes restore.

Switch moods to create separate profiles. Unsaved selections remain while switching moods or app screens, but refreshing discards unsaved changes. Remove a song and select a replacement to edit a saved profile, then save again. **Clear this profile** removes the current mood's saved profile and its draft while preserving other moods.

Profiles are local to this browser and address, shared by anyone using that browser, and independent of the connected Spotify account. They persist across tab closures when browser storage is allowed. The versioned `resonance.mood-profiles` local-storage entry contains only mood labels, Spotify song IDs, display titles/artists, and user-written notes; credentials, artwork, and full Spotify responses are not stored there. Storage failures show an error rather than claiming a save succeeded. Disconnecting Spotify leaves profiles intact so they can still be viewed or cleared.

In **Discover**, choose a saved mood under **Personalize with**, then submit your prompt. The default is **Off · prompt only**. Choosing a profile sends only its mood and your written notes to the local recommendation service. Smart and embeddings-only modes embed this text using local Ollama; the baseline uses TF-IDF without a model. Saved Spotify song IDs, titles, and artists are never sent with the recommendation request or used to infer musical characteristics. Your three songs remain reference examples. The recommendation pool remains the 100-song catalog.

With personalization enabled, eligible tracks receive `0.75 × prompt similarity + 0.25 × profile similarity`. Baseline similarity uses TF-IDF; the other modes use embedding cosine similarity, with negative profile similarities clipped to zero. A track must have positive prompt similarity to enter the results, and all current-request hard filters still apply. Profile mood and notes are soft ranking signals and do not become new filters. Put requirements such as “without vocals” in the current Smart prompt or use the explicit filter controls. The 25% weight is a demonstration default, not a measured optimum. Selecting a profile may change ordering but does not guarantee different results for every prompt. Results identify the profile actually used, even if you change the selector before rerunning.

After this backend update, stop the running app with **Ctrl+C**, run **`./run.sh`** again, and refresh the browser. A server started before this update cannot accept profile requests; the selector shows a restart instruction until the updated backend is loaded. Existing saved profiles are retained. Disabling personalization omits the profile field and restores the original ranking behavior. Profile embedding failures are explicit errors, not silent fallbacks.

The user confirmed that saved songs and notes restore after refreshing. Additional manual checks: create Happy without changing Calm; remove a song and verify saving requires a replacement; clear Happy and confirm Calm remains. For ranking, keep the same prompt and filters, run once with a saved profile and once with **Off**, and check the results label each time. Automated tests verify ranking changes on controlled examples and enforce filters and request-field isolation. Interactive verification of the new Discover selector remains pending.

## NLP architecture

```mermaid
flowchart TD
  A[React: mood or activity prompt] --> B[FastAPI /api/recommend]
  B --> C[LangChain prompt and ChatOllama]
  C --> D[Pydantic preferences and source-grounding checks]
  D --> E[Hard metadata filters]
  E --> F[Local MiniLM embeddings and cosine ranking]
  F --> R[Optional 75/25 prompt and profile similarity blend]
  P[Selected saved mood and user-written notes] --> R
  R --> G[Catalog songs and tag-based explanations]
  G --> H[React Spotify PKCE client]
  H --> I[Resolve real tracks and save user-selected playlist]
```

Three methods can be compared in the interface:

| Method | Intent extraction | Ranking |
| --- | --- | --- |
| TF-IDF baseline | None; use explicit UI filters | Normalized TF-IDF unigram/bigram vectors and cosine similarity |
| Embeddings only | None; use explicit UI filters | Local MiniLM embeddings through LangChain's `OllamaEmbeddings` |
| Smart | LangChain + local `ChatOllama`, validated structured output | MiniLM retrieval with extracted preferences and explicit filters |

This is a fixed workflow, not an autonomous agent. The LLM extracts preferences; it cannot invent song records or execute Spotify actions. UI filters override inferred preferences. Source-grounding checks remove hard constraints that are not supported by the prompt, and explicitly excluded genres/languages are filtered before ranking. Optional profile text is kept out of intent extraction and only influences ranking. Personalization defaults to off so the three comparison modes can still be evaluated without it. Explanations cite stored tags and descriptions rather than asserting acoustic measurements.

`backend/intent.py` owns the Smart-mode prompt, structured `ChatOllama` chain, response validation, extraction timeout, and source-grounding rules. `backend/pipeline.py` calls this module before filtering and ranking. Only the current user-written prompt enters the chat model; saved profile notes remain a separate similarity input. Baseline and embeddings-only modes skip chat extraction.

The extractor returns validated moods, activities, genre, language, vocal style, artist, and genre/language exclusions. It checks hard constraints against the user's words, restores canonical catalog labels, and removes unsupported model constraints. Mood/activity tags must also be supported by the prompt, allowing the baseline's explicit synonym mappings (for example, peaceful → calm and studying → study). Unsupported tags such as “driving” on a request that only mentions an artist are removed. The original prompt still enters semantic ranking, so meaning not captured by these tags remains available to the embedding model. Explicit exclusion lists stop at unrelated phrases and contrast boundaries: “no vocals with Tamil songs” retains Tamil and requests instrumentals; it does not exclude Tamil. “No indie rock” excludes that specific genre without excluding every Rock subgenre. Direct artist requests such as “songs by Adele” can set an artist filter; “similar to Adele” leaves the artist filter unset so similarity search can find other artists.

These rules cover common English requests, not every grammatical construction. The schema has one positive genre, language, artist, and vocal style, so complex alternatives or contradictory instructions need clearer wording or explicit UI filters. Unsupported requested labels such as Korean or Metal are preserved when explicitly extracted rather than replaced with a different catalog label; they can legitimately produce no results. Timeouts, invalid structured responses, and connection/model failures return actionable `503` errors with Ollama setup guidance. Smart mode never silently switches methods after an extraction failure.

To check the intent module independently, run `.venv/bin/python -m pytest -q tests/test_intent.py`. After restarting the backend for this update, try these in Smart mode:

| Request | Expected hard preferences |
| --- | --- |
| `calm music for studying without vocals` | Instrumental |
| `Tamil romantic songs` | Tamil |
| `energetic Tamil songs, no rock` | Tamil; exclude Rock |
| `jazz without singing` | Jazz; instrumental |
| `songs similar to Adele` | No exact-artist filter |
| `relaxing songs, no instrumentals` | Sung vocals |

Module 3 verification: 53 focused intent tests and 172 backend tests passed. All six examples above also passed their hard-preference checks using real local `llama3.2:3b` responses. Requests were serialized by the actual LangChain/Ollama chain, sent to local Ollama with curl, and the captured replies were replayed through that chain's parser and source checks because the development sandbox blocks Python outbound sockets. The local report is `.cache/intent-smoke/latest.json`. This is a six-example development check, not a language-understanding benchmark or an interactive browser verification.

Catalog embeddings are cached under `.cache/embeddings` and keyed by document content, model tag, and Ollama URL. After replacing a model with different weights under the same tag, delete that cache. The first semantic request builds the index and may take longer. Local inference is serialized to avoid overloading a laptop.

No Spotify response, artwork, lyrics, listening history, or audio is fed into the NLP models. The independently written catalog is the recommendation source; Spotify provides identity matching, discovery links, search results, and playlist actions.

## Standalone TF-IDF baseline

The baseline uses only the Python standard library. It can run even when the web backend, Ollama, and Spotify are unavailable:

```sh
python3 -S recommend.py "romantic" --language Tamil --vocals sung --limit 3
python3 -S recommend.py "calm study focus" --vocals instrumental --json
```

`backend/catalog.py` loads and validates the CSV, and `recommender.py` ranks its records. Existing imports of `Track`, `load_catalog`, and `DEFAULT_CATALOG` from `recommender` remain supported.

The engine normalizes Unicode/case, removes a small stopword list, applies explicit English synonym aliases, and builds unigram/bigram features. Mood and activity fields occur twice in each document to increase their term-frequency contribution. With `N` documents and document frequency `df`, weights use:

```text
idf = 1 + log((1 + N) / (1 + df))
weight = (1 + log(term_frequency)) * idf
```

Document and query vectors are L2-normalized, and their dot product gives cosine similarity. The index is fitted only on catalog text; out-of-vocabulary query terms are ignored. A query containing only unknown terms, stopwords, or punctuation returns no matches. Tied scores are ordered by stable track ID. [TF-IDF reference](https://scikit-learn.org/stable/modules/feature_extraction.html#tfidf-term-weighting)

Explicit genre, language, and vocal filters are combined before the result limit, match whole catalog labels case-insensitively, and tolerate surrounding whitespace. Unknown or conflicting filters return no matches; they are never silently relaxed. The baseline does not parse negation or infer hard constraints from prose: pass `--vocals instrumental` when that is required. Scores are text similarity, not probabilities that a listener will enjoy a song.

## API

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Backend status, Ollama reachability, and installed model readiness |
| `GET /api/config` | Public Spotify client ID, redirect URI, available filters, and profile-personalization support |
| `POST /api/recommend` | Ranked songs, extracted preferences, warnings, and measured latency |
| `POST /api/spotify/token` | Same-origin relay for PKCE authorization-code exchange and token refresh |

Example request:

```json
{
  "query": "calm music for studying without vocals",
  "mode": "smart",
  "limit": 8,
  "genre": null,
  "language": null,
  "vocals": null,
  "profile": {"mood": "Calm", "notes": "Gentle piano and an unhurried pace"}
}
```

Omit `profile` or set it to `null` to disable personalization. Its allowed fields are `mood` (one of the six saved moods) and optional `notes` (up to 500 characters). Extra fields, including song data, are rejected. The response's `personalization` is either `{ "mood": "Calm", "weight": 0.25 }` or `null` when no profile was applied; written notes are not echoed. An empty result does not claim a profile was applied.

The API returns `503` with setup guidance if a model is unavailable. It never silently substitutes TF-IDF while claiming to have used the smart method. The baseline remains available as an explicit choice. Request length, result limits, schema fields, and vocal styles are validated.

## Tests and evaluation

```sh
.venv/bin/python -m pytest -q
cd frontend
npm run typecheck
npm test
cd ..
.venv/bin/python -m evaluation.evaluate --mode baseline --output evaluation/results-baseline.json
# With Ollama running:
.venv/bin/python -m evaluation.evaluate --mode all --output evaluation/results-all.json
```

Evaluation reports Precision@5, binary nDCG@5, median request latency, index load/build time, and per-query rankings. `evaluation/queries.json` contains **20 author-labelled pilot prompts written during development**. They demonstrate the evaluation machinery; they are not a held-out benchmark or independent user study. The labels are subjective and potentially incomplete, so do not present these results as measured user satisfaction or general recommendation accuracy.

For a final college report, freeze the system and collect new independently rated prompts. Compare all three methods on those prompts, preserve disagreements, and report cold-start costs and hardware alongside latency.

Tests cover filtering and negation safeguards, invented constraint removal, model failure behavior, cache invalidation, request validation, OAuth state and PKCE, refresh/disconnect races, track identity matching, rate limiting, safe playlist retries, mood-profile validation and storage, profile ranking, disabling personalization, and keeping Spotify fields out of recommendation requests.

## Scope and limitations

- The catalog contains 100 tracks, is English-heavy, and uses subjective AI-assisted demo annotations. It does not represent the entire Spotify catalog or independently validated relevance labels.
- Initial prompts are English; song-language filters include English, Hindi, Tamil, and Telugu. `None` indicates no assigned sung language. Wordless sampled vocals are marked as vocals rather than guaranteed instrumental-only audio.
- Similarity scores measure text similarity, not confidence or the probability a user will like a song. Small local models can misunderstand complex requests. The source-grounding checks cover common explicit constraints, not every linguistic construction.
- A sung-language preference and instrumental-only preference may have no intersection. The app explains this rather than silently relaxing either constraint.
- This is a local development app bound to loopback. A public deployment needs a reachable Python/Ollama host, HTTPS, operational hardening, and an updated Spotify redirect URI. Static hosting alone cannot run the local model.
- No browser preview could be launched inside the development sandbox because it prohibits listening sockets. The frontend build/type checks, in-process API tests, mocked Spotify tests, and direct local Ollama smoke tests can be verified separately.

## Project layout

```text
backend/              Catalog validation, FastAPI, typed schemas, LangChain/Ollama retrieval
backend/intent.py     Structured preference extraction and source-grounding checks
frontend/             React/TypeScript interface and Spotify PKCE client
data/songs.csv        Song catalog with original demonstration annotations
evaluation/           Pilot relevance labels and ranking metrics
tests/                Backend, retrieval, and evaluation tests
recommender.py        Dependency-free TF-IDF baseline
recommend.py          Baseline command-line interface
build.py              Frontend type check and build helper
serve.py / run.sh     Local application launcher
```

References: [LangChain ChatOllama](https://docs.langchain.com/oss/python/integrations/chat/ollama), [Ollama structured output](https://docs.ollama.com/capabilities/structured-outputs), [MiniLM embeddings](https://ollama.com/library/all-minilm), [Spotify PKCE](https://developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow).
