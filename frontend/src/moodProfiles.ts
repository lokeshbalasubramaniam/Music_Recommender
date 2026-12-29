import type { SpotifyTrack } from './types';

export const MOODS = ['Calm', 'Happy', 'Focused', 'Energetic', 'Melancholic', 'Romantic'] as const;
export type Mood = typeof MOODS[number];
export interface MoodSeed { id: string; title: string; artist: string }
export interface MoodProfile { mood: Mood; tracks: MoodSeed[]; notes: string }
export type ProfileStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export const PROFILE_KEY = 'resonance.mood-profiles';
export const NOTES_LIMIT = 500;

function isMood(value: unknown): value is Mood {
  return typeof value === 'string' && MOODS.some(mood => mood === value);
}

// Whitelist display fields: neither credentials nor full Spotify responses belong here.
export function validateProfile(value: unknown): MoodProfile {
  if (!value || typeof value !== 'object') throw new Error('Invalid mood profile.');
  const input = value as Record<string, unknown>;
  if (!isMood(input.mood)) throw new Error('Choose a mood from the list.');
  if (!Array.isArray(input.tracks) || input.tracks.length !== 3) throw new Error('Choose exactly three songs before saving.');
  const tracks = input.tracks.map((item: unknown): MoodSeed => {
    if (!item || typeof item !== 'object') throw new Error('Select a valid Spotify song.');
    const track = item as Record<string, unknown>;
    if (typeof track.id !== 'string' || !/^[A-Za-z0-9]{22}$/.test(track.id)
      || typeof track.title !== 'string' || !track.title.trim() || track.title.length > 1000
      || typeof track.artist !== 'string' || !track.artist.trim() || track.artist.length > 1000) {
      throw new Error('Select a valid Spotify song.');
    }
    return { id: track.id, title: track.title.trim(), artist: track.artist.trim() };
  });
  if (new Set(tracks.map(track => track.id)).size !== 3) throw new Error('Choose three different songs.');
  if (typeof input.notes !== 'string' || input.notes.length > NOTES_LIMIT) throw new Error(`Keep your notes within ${NOTES_LIMIT} characters.`);
  return { mood: input.mood, tracks, notes: input.notes.trim() };
}

export function seedFromSpotify(track: SpotifyTrack): MoodSeed {
  return { id: track.id, title: track.name, artist: track.artists.map(artist => artist.name).join(', ') };
}

function validateProfiles(values: unknown): MoodProfile[] {
  if (!Array.isArray(values) || values.length > MOODS.length) throw new Error('Invalid mood profiles.');
  const profiles = values.map(validateProfile);
  if (new Set(profiles.map(profile => profile.mood)).size !== profiles.length) throw new Error('Duplicate saved moods.');
  return profiles;
}

export function readProfiles(storage: ProfileStorage): { profiles: MoodProfile[]; error: string } {
  try {
    const raw = storage.getItem(PROFILE_KEY);
    if (raw === null) return { profiles: [], error: '' };
    const data = JSON.parse(raw);
    if (!data || data.version !== 1) throw new Error('Unsupported profile format.');
    return { profiles: validateProfiles(data.profiles), error: '' };
  } catch {
    return { profiles: [], error: 'Saved mood profiles could not be read. Browser storage may be unavailable or the saved data may be damaged. Saving a new profile will replace the unreadable data.' };
  }
}

export function writeProfile(storage: ProfileStorage, profiles: MoodProfile[], profile: MoodProfile): MoodProfile[] {
  const checked = validateProfile(profile);
  const next = validateProfiles([...profiles.filter(item => item.mood !== checked.mood), checked]);
  try { storage.setItem(PROFILE_KEY, JSON.stringify({ version: 1, profiles: next })); }
  catch { throw new Error('Your profile could not be saved. Allow browser storage or free some space, then try again. Your selections are still here.'); }
  return next;
}

export function clearProfile(storage: ProfileStorage, profiles: MoodProfile[], mood: Mood): MoodProfile[] {
  const next = validateProfiles(profiles.filter(profile => profile.mood !== mood));
  try {
    if (next.length) storage.setItem(PROFILE_KEY, JSON.stringify({ version: 1, profiles: next }));
    else storage.removeItem(PROFILE_KEY);
  } catch { throw new Error('Your saved profile could not be cleared. Allow browser storage, then try again.'); }
  return next;
}
