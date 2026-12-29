# Resonance: module-by-module work plan

Build and review one module at a time. Existing application files are a draft to inspect and reuse; their presence does not mark a module complete.

Follow the [module-approval skill](skills/module-approval/SKILL.md). Explicit user permission is required before implementing each module; selecting a module for discussion is not implementation approval.

For each module:

1. Present its scope, inputs/outputs, affected files, and completion checks.
2. Obtain explicit user permission for that module, unless that permission has already been given.
3. Implement or refactor only the approved scope and the minimum dependency changes it needs.
4. Run its completion checks.
5. Report what changed, what passed, and anything still blocked.
6. End the task at that module's boundary. Obtain permission before starting another unapproved module.

The target filenames below describe the intended organization. New files and moves should happen during the corresponding module, not all at once.

## Implementation priorities (updated 2026-12-02)

The user requested that visual polish and minor changes be left until the end, with major product design and implementation taking priority. Work next on substantive recommendation capability rather than standalone code moves or cosmetic revisions.

The user subsequently selected option 2: an external similarity API. Module 13 is the next proposed implementation scope. Expanding a local catalog is an alternative, not a prerequisite for that provider-based path.

Proposed order, with separate approval still required for each implementation scope:

1. **Module 13: Live Last.fm song recommendations.** Obtain similar tracks for selected Last.fm examples, incorporate user-written mood preferences through available community tags, and match results on Spotify.
2. **Module 12: Feedback-driven refinement.** Let a user say whether a recommendation fits the mood and apply that feedback to later ranking, once the selected provider's permitted data use is established.
3. Complete functional gaps in recommendation integration and playlist saving, and validate recommendation quality under Modules 5, 8, and 9. Treat correctness fixes and required tests as part of the feature being implemented.
4. Finish standalone module extraction and code cleanup under Modules 4–8, then visual polish, screenshots, and portfolio presentation. A small dependency change needed for a core feature can be included in that approved feature's scope; it does not authorize unrelated module-wide refactoring.

Modules 10–11 remain documented as the alternative independently described local-catalog path, deferred while pursuing Module 13.

Modules 2, 2A, 2B, and 3 retain their completed status. The prior Module 4 proposal has not been approved and is deferred as a standalone refactor. The newly proposed Modules 10–12 below are plans, not implementation approvals or completed functionality.

The immediate design dependency is a source of independent song metadata and a realistic seed-coverage strategy. Do not promise that every track returned by Spotify search can be analyzed or used as a supported recommendation seed. New Spotify applications cannot rely on the restricted Recommendations or Audio Features endpoints ([official API changes](https://developer.spotify.com/blog/2024-11-27-changes-to-the-web-api)), and Spotify Content must stay out of AI/model inputs ([Developer Policy, III.14](https://developer.spotify.com/policy)).

## 1. Project setup and API foundation

- [ ] Review the Python and frontend dependencies, environment template, and launch/build commands.
- [ ] Keep configuration in `backend/config.py` and shared request/response schemas in `backend/models.py`.
- [ ] Keep application construction and route registration in `backend/main.py`.
- [ ] Make backend/model readiness visible without requiring Spotify credentials.

**Completion check:** The documented local launch works, `/api/health` and `/api/config` respond, and invalid recommendation requests are rejected. Report a runtime restriction separately if the development environment cannot open a listening port.

**Depends on:** Nothing.

## 2. Song catalog and TF-IDF baseline

- [x] Validate `data/songs.csv`: unique IDs, required fields, language and vocal assignments, and annotation provenance.
- [x] Isolate catalog loading and validation in `backend/catalog.py`.
- [x] Keep the baseline in `recommender.py`, with deterministic ranking and no model dependency.
- [x] Support explicit genre, language, and vocal filters.

**Completion check:** A known title ranks correctly, unknown vocabulary has sensible behavior, malformed catalog rows fail clearly, and requested filters are respected.

**Verified:** 100 structurally valid catalog entries; 39 focused catalog/baseline tests and 87 backend tests pass. The CLI runs with site packages disabled. The annotation review corrected `Intro` to include wordless vocals, leaving 15 instrumental and 85 vocal entries. AI-assisted tag provenance and recording-level verification limits are documented in `data/README.md`.

**Depends on:** Module 1.

## 2A. Mood onboarding and saved preferences

Approved addition: collect a user's own examples before integrating personalization into ranking.

- [x] Add a mood-profile screen with six mood choices and the existing Spotify client for song search and pagination.
- [x] Require exactly three distinct Spotify tracks per saved mood and accept optional user-written notes of up to 500 characters.
- [x] Save, restore, edit, and clear profiles in browser local storage; keep credentials and full Spotify responses out of profile records.
- [x] Preserve unsaved drafts while switching moods or app views, show storage/search errors, and support narrow screens and keyboard controls.
- [x] Keep Spotify song details out of model requests. Module 2B adds explicit opt-in use of the user's mood and written notes.

**Completion check:** Profile persistence restores three distinct songs and notes, invalid/duplicate selections cannot be saved, editing or clearing one mood preserves another, and storage failures are explicit. Frontend tests, type checks, and the production build pass. Record browser interaction verification separately.

**Verified at completion:** 10 new profile validation/storage tests and the 17 existing Spotify client tests passed (27 frontend tests total); TypeScript checking and the production build passed. The user subsequently confirmed that saved songs and notes restore after refreshing in their browser. The running local server served the rebuilt frontend. This module made no backend or ranking changes.

**Depends on:** The existing Spotify authentication/search draft for connected searches. Saved profiles can be viewed, edited, and cleared without Spotify. Ranking integration is covered by Module 2B; expanding the 100-track candidate catalog requires a separate scope.

## 2B. Profile-aware recommendations

Approved addition: use a selected saved mood and user-written notes as soft preferences when ranking the current catalog.

- [x] Add an explicit saved-profile selector in Discover, defaulting to off, and update it after successful profile saves or clears.
- [x] Send only mood and notes to the recommendation API; reject Spotify song fields and other extra profile fields.
- [x] Blend 75% current-prompt similarity and 25% profile similarity in baseline, semantic, and Smart modes; retain positive prompt matches and apply current-request filters before ranking.
- [x] Keep profile text separate from intent extraction so it cannot create or override hard constraints.
- [x] Identify the profile used in responses and explanations, restore the original behavior when disabled, and report errors instead of silently dropping personalization.
- [x] Update profile privacy/scope text and show a restart instruction when the running backend lacks profile support.

**Completion check:** Changing profile notes can change ordering, explicit filters remain in force despite conflicting profile text, disabling personalization restores the previous songs and scores, and only allowed profile fields cross the API boundary. Frontend tests, backend tests, type checks, and the production build pass. Record interactive verification separately.

**Verified:** 32 new backend personalization cases bring the backend suite to 119 passing tests; 4 new API-client tests bring the frontend suite to 31 passing tests. TypeScript checking and the production build pass. A live local Ollama capture produced 104 finite 384-dimensional MiniLM vectors. Replaying those vectors through the new in-process API changed semantic ranking for the example profiles, preserved the instrumental filter, and restored results when personalization was disabled. This replay did not exercise live chat extraction or the browser. The running server serves the updated frontend but still needs a restart to load the new backend; interactive verification of the new selector remains pending. These checks establish software behavior, not recommendation quality or user satisfaction.

**Depends on:** Module 2A and the existing recommendation pipeline draft. Selected Spotify songs remain reference examples; no musical characteristics are inferred from them. The candidate catalog remains 100 tracks. Broader refactoring in Modules 3–5 is outside this scope.

## 3. LangChain and Ollama preference extraction

- [x] Extract prompt construction and `ChatOllama` integration from `backend/pipeline.py` into `backend/intent.py`.
- [x] Return validated preferences: moods, activities, genre, language, vocal style, artist, and exclusions.
- [x] Ground hard constraints in the user's words and handle common negation cases.
- [x] Return an actionable error when the language model is unavailable.

**Completion check:** Example requests produce valid structured preferences; “without vocals” is preserved; invented exclusions are removed; model failures are explicit.

**Verified:** 53 focused intent tests and all 172 backend tests pass. Tests cover structured LangChain/Ollama HTTP serialization and parsing, source grounding, explicit and negated vocal preferences, genre/language exclusions, direct versus similar-artist requests, malformed output, cancellation on timeout, actionable API failures, and preservation of profile/ranking behavior. Six real SDK-serialized requests were sent to local `llama3.2:3b` through curl; their captured responses were replayed through the same SDK parser, Pydantic validation, and source-grounding rules. All six expected hard-preference checks passed. The local report is `.cache/intent-smoke/latest.json` (ignored runtime evidence, not a benchmark). Live responses also exposed invented activities on an artist-similarity request; source checks now remove unsupported mood/activity tags while retaining known lexical synonyms. The new backend must be loaded by restarting `./run.sh`; an interactive browser check after this refactor remains pending. Retrieval and frontend refactoring are outside this completed scope.

**Depends on:** Modules 1–2.

## 4. Semantic retrieval

**Priority:** Standalone extraction/refactoring deferred until after the core functionality above. Required retrieval fixes can be scoped as dependencies of an approved core feature.

- [ ] Extract MiniLM embedding generation, caching, and similarity ranking into `backend/retrieval.py`.
- [ ] Embed independently written catalog descriptions through LangChain's `OllamaEmbeddings`.
- [ ] Apply metadata constraints before selecting the top results.
- [ ] Invalidate cached indexes when catalog content or model configuration changes.

**Completion check:** Semantic search returns existing catalog IDs, respects filters, reuses a valid cache, and handles missing models or invalid vectors clearly.

**Depends on:** Module 2. Does not require Spotify or the intent extractor.

## 5. Recommendation service and API

- [ ] Reduce `backend/pipeline.py` to orchestration of intent extraction, filtering, retrieval, and response construction.
- [ ] Keep baseline, embeddings-only, and smart modes distinct.
- [ ] Make explicit UI filters override inferred preferences.
- [ ] Produce explanations grounded in stored metadata, with warnings for conflicting or impossible requests.

**Completion check:** `/api/recommend` works end to end for each method. It never invents song records, silently relaxes hard filters, or reports smart inference after falling back to a different method.

**Depends on:** Modules 1–4.

## 6. Spotify authentication and track search

- [ ] Separate `frontend/src/spotify.ts` into `spotify/auth.ts`, `spotify/client.ts`, and `spotify/matching.ts` as needed.
- [ ] Implement PKCE authorization, state validation, refresh, and disconnect.
- [ ] Implement paginated search, rate-limit handling, and conservative title/artist matching.
- [ ] Keep unmatched songs explicit and credentials out of source control.

**Completion check:** Mocked tests cover authentication failures, refresh/disconnect races, rate limits, and wrong-artist matches. A separate live check uses a configured Spotify Developer app; do not call mocked tests live verification.

**Depends on:** Module 1. Can be developed with fixed sample songs before Module 5 is integrated.

## 7. React discovery interface

**Priority:** Build the controls needed for core features as part of those approved scopes. Defer cosmetic redesign and unrelated component splitting until the final polish phase.

- [ ] Split `frontend/src/main.tsx` into an application entry point, pages, and reusable components.
- [ ] Suggested files: `App.tsx`, `pages/Discover.tsx`, `pages/SpotifySearch.tsx`, `components/SongCard.tsx`, and `components/Modal.tsx`.
- [ ] Connect prompt input, method selection, filters, recommendations, and Spotify search.
- [ ] Add clear loading, error, empty-result, keyboard, and mobile behavior.

**Completion check:** A user can submit a prompt, understand the active method and extracted preferences, inspect recommendations, and open Spotify links. Type checks and the production build pass. Record browser verification separately.

**Depends on:** Modules 5–6. Use fixtures while either dependency is incomplete.

## 8. Mix builder and playlist saving

- [ ] Isolate mix state in `hooks/useMix.ts` and the mix screen in `pages/Mix.tsx`.
- [ ] Isolate playlist operations in `spotify/playlists.ts`.
- [ ] Support adding/removing tracks, deduplication, tab-scoped persistence, and JSON export.
- [ ] Review matched and unmatched tracks before creating a private Spotify playlist.
- [ ] Make partial-save retries finish the existing playlist without duplicated tracks.

**Completion check:** Mix operations work independently; mocked playlist retries are safe; a live save is verified only with the user's configured Spotify connection and explicit in-app save action.

**Depends on:** Modules 6–7.

## 9. Evaluation and portfolio delivery

- [ ] Review `evaluation/evaluate.py` and its relevance judgments.
- [ ] Compare TF-IDF, embeddings-only, and smart recommendations using Precision@5, nDCG@5, and measured latency.
- [ ] Distinguish development pilot labels from independently collected held-out judgments.
- [ ] Finish setup documentation, the architecture diagram, limitations, screenshots, and a demo recording.

**Completion check:** Another person can follow the setup instructions and reproduce the reported checks. Every result states its dataset, method, and verification limits; no unrun study or unverified integration is presented as complete.

**Depends on:** Modules 2–8. Evaluation utilities can be developed earlier against the baseline.

## 10. Independent catalog and seed coverage

**Status:** Alternative local-catalog path, deferred after selection of the external similarity API; not approved for implementation.

- [ ] Select an independent metadata source and document its provenance, permitted use, coverage, and annotation limitations before importing it. Keep Spotify API responses out of musical descriptions/model inputs.
- [ ] Define the independent song representation needed for seed similarity: stable catalog identity, available genre/mood/activity/language/vocal information, and a usable description. Distinguish missing information from measured or validated attributes.
- [ ] Implement a reproducible import/validation path and expand the candidate pool beyond the current 100 entries, reporting the actual size and language/genre coverage. Retain the original catalog as a regression fixture.
- [ ] Define how a user-selected song maps to an independent catalog record. Require review for uncertain identities and preserve an explicit unsupported state.
- [ ] Report seed coverage rather than claiming every Spotify search result is supported. Decide whether original user-written per-song descriptions can supplement unmapped seeds before including that behavior in an implementation proposal.

**Design decisions still required:** Metadata source, achievable catalog size, available annotation quality, identity-mapping method, and the unsupported-seed experience. Read-only research and a concrete design proposal can precede implementation approval.

**Likely affected areas:** `data/`, catalog import/validation, shared schemas, and the minimum profile selection changes needed to show catalog coverage. Final filenames and acceptance targets must be stated in the implementation proposal.

**Completion check:** An import can be reproduced; records are structurally valid and provenance is documented; the app can rank a larger candidate pool; supported and unsupported seed examples are distinguished without false identity matches. Report actual counts and coverage, not an assumed catalog target.

**Depends on:** Module 2 and an approved data-source design. Uses the existing retrieval implementation initially.

## 11. Song-driven personalization

**Status:** Alternative local-catalog path, deferred after selection of the external similarity API; not approved for implementation.

- [ ] Extend saved profiles with validated references to independent song records, preserving existing saved selections and notes.
- [ ] Build a taste representation from supported seed descriptions and blend it with the current prompt under a documented ranking rule. Only independent descriptions and user-written annotations enter the model; Spotify identifiers and responses remain integration/display data.
- [ ] Make replacing a supported seed change the taste representation even when the overall mood and notes are unchanged.
- [ ] Keep hard request/UI filters in force, exclude selected examples from discovery results, and show how many seeds contributed.
- [ ] Handle unsupported seeds explicitly. If a request uses only mood/notes because no seed representation is available, label that behavior accurately rather than claiming song-based personalization.

**Likely affected areas:** Profile storage/migration, profile UI, API schemas, ranking, catalog identity mapping, and focused tests.

**Completion check:** With the same prompt, mood, and notes, changing supported seeds can change ranking on controlled examples. Filters remain enforced, selected examples are excluded, and unsupported seeds never masquerade as analyzed songs. Disabling personalization restores the unpersonalized path.

**Depends on:** Modules 2A, 2B, 3, and 10. No promise of arbitrary Spotify-track seed coverage.

## 12. Feedback-driven refinement

**Status:** Proposed core feature; not yet approved for implementation.

- [ ] Add explicit fits-this-mood / does-not-fit feedback for independently described recommendation records.
- [ ] Save feedback per mood and let users inspect, undo, or clear it.
- [ ] Apply a documented, bounded feedback adjustment to subsequent ranking using independent catalog representations. Do not claim model retraining when only ranking weights or a profile vector change.
- [ ] Preserve hard constraints and explain whether seed preferences, notes, or feedback contributed to a result.

**Likely affected areas:** Feedback storage and schemas, recommendation controls, ranking, and tests. Persistence scope and weighting must be settled in the implementation proposal.

**Completion check:** Controlled feedback changes later ordering without violating filters; undo/clear removes its influence; saved feedback stays isolated by mood. Evaluate relevance with actual judgments before claiming improved recommendation quality.

**Depends on:** The selected recommendation path (Module 13 or Modules 10–11), permitted provider-data use, and a separately approved feedback design.

## 13. Live Last.fm song recommendations

**Status:** User selected the external similarity API approach. Concrete module proposal prepared; awaiting implementation approval under the project workflow.

Detailed scope and data flow: [Live Last.fm design](docs/LASTFM_DESIGN.md).

- [ ] Add a server-side Last.fm client, configuration, bounded requests/cache, typed API contracts, and clear upstream-error handling.
- [ ] Let users choose examples through Last.fm search; preserve existing profiles and make seed provenance and compatibility explicit.
- [ ] Retrieve similar tracks from supported examples, deduplicate candidates, exclude the examples themselves, and use available community tags for transparent mood/constraint matching.
- [ ] Keep provider responses out of AI-model inputs. Use LangChain/Ollama only for user-written request interpretation; aggregate similarity scores and tags with deterministic code.
- [ ] Add a live recommendation source that does not depend on the 100-song CSV, and reuse conservative Spotify matching, mix controls, and playlist saving.
- [ ] Verify provider errors, ranking changes with different seeds, metadata limits, profile compatibility, API data boundaries, and existing modes through focused/regression tests.

**Affected areas:** New `backend/lastfm.py` and `backend/discovery.py`, configuration/models/routes, frontend API/types/profile storage and profile/Discover wiring, tests, `.env.example`, and documentation. No unrelated cosmetic redesign or broad refactoring.

**Prerequisites:** A Last.fm key and appropriate provider access are required for a live check. Current access terms include Pro for non-scrobbling methods and separate research-use licensing; establish the college project's permitted use before sending live requests. Implementation with mocked provider responses does not require credentials or a subscription purchase.

**Completion check:** The live-source flow can be reviewed with mocked responses; seed changes affect candidate ranking, duplicates and seed songs are excluded, constraints are never silently relaxed, unsupported metadata remains explicit, and provider failures do not silently fall back to the 100-song catalog. Existing tests, new focused tests, type checking, and build pass. Record live provider and browser verification separately after configuration.

**Depends on:** Existing profile/intent/Spotify integration code and approval of this scope. It does not depend on completing local-catalog expansion.

## Suggested task wording

> Propose the work for Module 1 only. Review the existing draft without changing it, explain the intended changes and completion checks, and ask my permission before implementation.

Use the same wording with the next selected module number after reviewing each result. An explicit follow-up such as "Start Module 1" authorizes that module's documented scope.
