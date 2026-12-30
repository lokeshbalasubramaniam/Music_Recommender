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

