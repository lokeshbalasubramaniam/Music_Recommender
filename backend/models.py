from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class Preferences(BaseModel):
    """Only preferences explicitly stated in the request; unknown fields stay null."""

    model_config = ConfigDict(extra="forbid")
    moods: list[str] = Field(default_factory=list, max_length=8)
    activities: list[str] = Field(default_factory=list, max_length=8)
    genre: str | None = Field(default=None, max_length=60)
    language: str | None = Field(default=None, max_length=40)
    vocals: Literal["instrumental", "sung"] | None = None
    artist: str | None = Field(default=None, max_length=160)
    excluded_genres: list[str] = Field(default_factory=list, max_length=10)
    excluded_languages: list[str] = Field(default_factory=list, max_length=10)

    @field_validator("moods", "activities", "excluded_genres", "excluded_languages")
    @classmethod
    def clean_tags(cls, values: list[str]) -> list[str]:
        if any(len(value) > 60 for value in values):
            raise ValueError("Preference tags must be at most 60 characters")
        return list(dict.fromkeys(value.strip().casefold() for value in values if value.strip()))

    @field_validator("genre", "language", "artist", mode="before")
    @classmethod
    def clean_optional(cls, value):
        return value.strip() or None if isinstance(value, str) else value


Mood = Literal["Calm", "Happy", "Focused", "Energetic", "Melancholic", "Romantic"]


class RankingProfile(BaseModel):
    """User-written preferences only; Spotify song data is not accepted here."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    mood: Mood
    notes: str = Field(default="", max_length=500)


class AppliedProfile(BaseModel):
    mood: Mood
    weight: float = Field(ge=0, le=1)


class RecommendationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    query: str = Field(min_length=1, max_length=1000)
    mode: Literal["smart", "semantic", "baseline"] = "smart"
    limit: int = Field(default=8, ge=1, le=20, strict=True)
    genre: str | None = Field(default=None, max_length=60)
    language: str | None = Field(default=None, max_length=40)
    vocals: Literal["instrumental", "sung"] | None = None
    profile: RankingProfile | None = None


class SongResult(BaseModel):
    id: str
    title: str
    artist: str
    genre: str
    language: str
    vocals: Literal["instrumental", "sung"]
    moods: list[str]
    activities: list[str]
    description: str
    score: float
    matched_terms: list[str]
    explanation: str


class RecommendationResponse(BaseModel):
    mode: Literal["smart", "semantic", "baseline"]
    preferences: Preferences
    songs: list[SongResult]
    warnings: list[str] = Field(default_factory=list)
    elapsed_ms: float
    catalog_size: int
    personalization: AppliedProfile | None = None


class SpotifyCodeExchange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    grant_type: Literal["authorization_code"]
    client_id: str = Field(pattern=r"^[a-fA-F0-9]{32}$")
    code: str = Field(min_length=1, max_length=4096, repr=False)
    code_verifier: str = Field(pattern=r"^[A-Za-z0-9._~-]{43,128}$", repr=False)
    redirect_uri: str = Field(min_length=1, max_length=2048)


class SpotifyRefresh(BaseModel):
    model_config = ConfigDict(extra="forbid")
    grant_type: Literal["refresh_token"]
    client_id: str = Field(pattern=r"^[a-fA-F0-9]{32}$")
    refresh_token: str = Field(min_length=1, max_length=4096, repr=False)


SpotifyTokenRequest = Annotated[SpotifyCodeExchange | SpotifyRefresh, Field(discriminator="grant_type")]


class SpotifyTokenResponse(BaseModel):
    """Only the expected token fields are returned; credentials are not persisted."""

    access_token: str = Field(min_length=1, repr=False)
    token_type: Literal["Bearer"]
    expires_in: int = Field(gt=0, strict=True)
    scope: str = ""
    refresh_token: str | None = Field(default=None, min_length=1, repr=False)
