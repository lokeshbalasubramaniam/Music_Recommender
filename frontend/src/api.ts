import type { RecommendationResponse, Config, Health, Mode } from './types';
import type { MoodProfile } from './moodProfiles';

async function read<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...options, signal: options.signal || AbortSignal.timeout(280_000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 422 && Array.isArray(body.detail) && body.detail.some((error: { type?: string; loc?: string[] }) =>
      error.type === 'extra_forbidden' && error.loc?.length === 2 && error.loc[1] === 'profile')) {
      throw new Error('The running server does not support mood profiles yet. Restart ./run.sh and refresh the app.');
    }
    throw new Error(typeof body.detail === 'string' ? body.detail : 'The request could not be completed.');
  }
  return body;
}
export const getConfig = () => read<Config>('/api/config');
export const getHealth = () => read<Health>('/api/health');
export const recommend = (query: string, mode: Mode, filters: { genre: string; language: string; vocals: string; limit: number }, profile?: MoodProfile | null) =>
  read<RecommendationResponse>('/api/recommend', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, mode, limit: filters.limit, genre: filters.genre || null,
      language: filters.language || null, vocals: filters.vocals || null,
      ...(profile ? { profile: { mood: profile.mood, notes: profile.notes } } : {}) }),
    signal: AbortSignal.timeout(profile ? 370_000 : 280_000),
  });
