export type Mode = 'smart' | 'semantic' | 'baseline';
export type Vocals = 'instrumental' | 'sung';
export interface Preferences {
  moods: string[]; activities: string[]; genre: string | null;
  language: string | null; vocals: Vocals | null; artist: string | null; excluded_genres: string[]; excluded_languages: string[];
}
export interface SpotifyTrack {
  id: string; name: string; uri: string;
  artists: { name: string }[];
  album?: { name?: string; images?: { url: string }[] };
  duration_ms?: number;
}
export interface Song {
  id: string; title: string; artist: string; genre: string; language: string;
  vocals: Vocals | ''; moods: string[]; activities: string[]; description: string;
  score: number | null; matched_terms: string[]; explanation: string;
  spotify?: SpotifyTrack;
}
export interface RecommendationResponse {
  mode: Mode; preferences: Preferences; songs: Song[]; warnings: string[];
  elapsed_ms: number; catalog_size: number;
  personalization?: { mood: string; weight: number } | null;
}
export interface Config {
  spotify_client_id: string; spotify_redirect_uri: string; genres: string[];
  languages: string[]; catalog_size: number; profile_personalization?: boolean;
}
export interface Health {
  ollama_reachable: boolean; chat_ready: boolean; embeddings_ready: boolean;
  chat_model: string; embedding_model: string;
}
