from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


ROOT = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", extra="ignore")
    ollama_base_url: str = "http://127.0.0.1:11434"
    ollama_chat_model: str = "llama3.2:3b"
    ollama_embed_model: str = "all-minilm"
    spotify_client_id: str = ""
    spotify_redirect_uri: str = "http://127.0.0.1:8000/"
    inference_timeout: float = Field(default=90, gt=0, le=300)
    catalog_path: Path = ROOT / "data" / "songs.csv"
    embedding_cache_dir: Path = ROOT / ".cache" / "embeddings"
