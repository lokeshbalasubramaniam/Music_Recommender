# Live song similarity with Last.fm

Selected direction: option 2, an external similarity API. This is a concrete proposal for Module 13, pending the project's module-specific implementation approval. Visual polish and unrelated refactoring remain deferred.

## User flow

1. Select a mood and search Last.fm for three example songs. Keep attribution and a Last.fm link with each result.
2. Save the examples and optional user-written notes. Existing Spotify-based profiles remain readable; selecting Last.fm examples is an explicit action, not a silent export of old Spotify metadata.
3. In Discover, choose live song similarity, a saved profile, and a written request.
4. Fetch similar tracks for each supported Last.fm seed, combine the candidate lists, deduplicate songs, and exclude the chosen examples.
5. Use available Last.fm community tags to select/rank against the user's stated preferences. Show missing metadata and coverage limitations explicitly.
6. Match the final recommendations to Spotify by title and artist using the existing conservative matcher. Listen or add verified matches to a mix and save a private playlist through the existing flow.

This path obtains candidates at request time and does not rank the fixed 100-song CSV. The existing catalog methods remain separately selectable for comparison; provider failures must not silently switch to that catalog.

## Data boundaries

- LangChain/Ollama sees the current user-written request only. User-written profile mood/notes can supply additional text preferences under a documented rule.
- Last.fm responses, tags, similarity scores, song identities, and Spotify responses do not enter an AI model. Similarity aggregation and tag matching use deterministic application logic.
- Search for seeds in Last.fm rather than exporting Spotify search responses to Last.fm.
- Flow provider-supplied candidate identities toward Spotify search for matching/display; do not transfer Spotify listening history, profiles, or API responses back to the similarity provider.
- Keep a source marker on saved seeds and recommendations so provider attribution, matching, and compatibility do not depend on guessing from an identifier.

## Backend and ranking

- Add `backend/lastfm.py` for a fixed-host HTTPS client using the existing `httpx` dependency, and `backend/discovery.py` for live candidate orchestration.
- Add a server-only `LASTFM_API_KEY` setting. Readiness can be exposed as a boolean; never return the key in `/api/config`, error messages, or frontend bundles.
- Add typed seed-search and live-recommendation API contracts in `backend/models.py` and routes in `backend/main.py`.
- Use `track.search`, `track.getSimilar`, and `track.getTopTags`; keep request counts and candidates bounded. Attribute Last.fm and provide links to its track pages.
- Validate response shape and numerical scores. Last.fm can return an API error inside a successful HTTP response; handle invalid/restricted keys, rate limits, unavailable service, missing data, and timeouts explicitly.
- Combine similarity evidence from the selected seeds under a documented aggregation rule, then add a bounded tag-match contribution. Scores are ranking signals, not probabilities that a user will enjoy a song.
- Apply current-request constraints before the result limit. Do not invent unavailable language/vocal/genre annotations. Where a hard requirement cannot be established from available metadata, exclude the candidate or report that the provider cannot satisfy the requirement; never silently relax it.
- Explain seed contribution and community-tag evidence. Community tags are not audio measurements or verified language/vocal labels.
- Use a bounded, expiring cache appropriate to provider response headers and applicable storage limits, without persisting credentials alongside cached content.

## Frontend integration

- Extend profile storage and shared types with explicit seed provenance, preserving existing saved profiles through migration.
- Add Last.fm seed search to the mood-profile flow and a live-source selector to Discover.
- Identify legacy Spotify examples that cannot be used as Last.fm seeds without reselection. Do not claim those examples contributed to live similarity.
- Identify live results and provider scores accurately instead of displaying them as TF-IDF/embedding scores from the 100-song catalog.
- Reuse the current result cards, Spotify matcher, mix controls, and playlist flow with only the changes necessary for this feature.

Likely files: `backend/lastfm.py`, `backend/discovery.py`, `backend/config.py`, `backend/models.py`, `backend/main.py`, frontend API/types/profile storage and mood-profile/Discover wiring, focused tests, `.env.example`, and README setup notes.

## Completion checks

- Mocked provider tests exercise valid results, HTTP-200 error payloads, timeouts, malformed responses, access restrictions, and rate limits.
- Changing supported seed songs can change results while the prompt and notes stay fixed.
- Candidate deduplication, seed exclusion, constraints, source attribution, and conservative Spotify matching are enforced.
- Missing or unsupported seeds/tags remain visible; there is no silent fallback to the local catalog or an LLM-generated list.
- Existing profile restoration and catalog modes remain covered by regression tests. Backend tests, frontend tests, type checking, and production build pass.
- A live verification is recorded separately, only after a valid provider key and suitable access are configured. Mocked tests must not be described as live verification.

## Access prerequisites

No Last.fm credentials were supplied for this proposal. Build and mocked verification can be completed without them. For live use, the developer configures the key locally in `.env`; it should not be pasted into chat or committed.

The current Last.fm announcement requires Pro for non-scrobbling methods and says research use needs a suitable licence. Confirm whether this college project's use is covered before live testing. This proposal does not purchase a subscription, register an account, contact a provider, or claim that access has been granted.

Primary references:

- [Last.fm similar-track method](https://www.last.fm/es/api/show/track.getSimilar)
- [Last.fm track tags](https://www.last.fm/api/show/track.getTopTags)
- [Last.fm access announcement](https://support.last.fm/t/api-keys-will-require-pro-from-1st-december/121030)
- [Last.fm API terms](https://www.last.fm/api/tos)
- [Spotify Developer Policy](https://developer.spotify.com/policy)
