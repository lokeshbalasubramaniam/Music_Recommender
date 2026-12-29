import type { Song, SpotifyTrack } from './types';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Token = { access: string; refresh: string; expires: number; clientId: string };
export type PendingPlaylist = { id: string; name: string; uris: string[] };
const TOKEN_KEY = 'resonance.spotify';
const AUTH_KEY = 'resonance.oauth';
const PLAYLIST_KEY = 'resonance.pending-playlist';

export class SpotifyError extends Error {
  constructor(message: string, public status = 0) { super(message); this.name = 'SpotifyError'; }
}

function identity(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/\band\b/g, '').replace(/[^\p{L}\p{N}]/gu, '');
}
export function matchTrack(song: Pick<Song, 'title' | 'artist'>, candidates: SpotifyTrack[]): SpotifyTrack | undefined {
  const title = identity(song.title);
  const artist = identity(song.artist.split(/ feat\.? | featuring /i)[0]);
  const collaborators = song.artist.split(/ and | with /i).map(identity);
  return candidates.find(track => /^[A-Za-z0-9]{22}$/.test(track.id)
    && identity(track.name.split(/ [–-] /)[0]) === title
    && (track.artists.some(candidate => identity(candidate.name) === artist)
      || (collaborators.length > 1 && collaborators.every(name => track.artists.some(candidate => identity(candidate.name) === name)))));
}
export function trackLink(track: SpotifyTrack): string {
  if (!/^[A-Za-z0-9]{22}$/.test(track.id)) throw new Error('Invalid Spotify track ID');
  return `https://open.spotify.com/track/${track.id}`;
}
export function artwork(track?: SpotifyTrack): string | undefined {
  return track?.album?.images?.map(image => image.url).find(value => {
    try { const url = new URL(value); return url.protocol === 'https:' && url.hostname === 'i.scdn.co'; }
    catch { return false; }
  });
}
export function songFromSpotify(track: SpotifyTrack): Song {
  return { id: `spotify:${track.id}`, title: track.name, artist: track.artists.map(a => a.name).join(', '),
    genre: 'Spotify', language: '', vocals: '', moods: [], activities: [], description: '', score: null,
    matched_terms: [], explanation: 'Found through Spotify search. No mood or language tags have been verified.', spotify: track };
}

export class SpotifyClient {
  private token: Token | null = null;
  private refreshing: Promise<void> | null = null;
  private epoch = 0;
  constructor(public redirectUri: string, private storage: Store, private fetcher: typeof fetch = globalThis.fetch) {
    try {
      const token = JSON.parse(storage.getItem(TOKEN_KEY) || 'null');
      if (token && typeof token.access === 'string' && typeof token.refresh === 'string'
        && typeof token.clientId === 'string' && Number.isFinite(token.expires)) this.token = token;
    } catch { storage.removeItem(TOKEN_KEY); }
  }
  get connected(): boolean { return Boolean(this.token); }
  disconnect(): void {
    this.epoch++;
    this.token = null;
    for (const key of [TOKEN_KEY, AUTH_KEY, PLAYLIST_KEY]) this.storage.removeItem(key);
  }
  private async fetchTimed(url: string, options: RequestInit): Promise<{ response: Response; data: any }> {
    const local = url.startsWith('/');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), local ? 25_000 : 20_000);
    try {
      // Native browser fetch rejects the client instance as its receiver.
      const response = await this.fetcher.call(globalThis, url, { ...options, signal: controller.signal });
      let data: any = {};
      if (response.status !== 204) {
        try { data = await response.json(); }
        catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
          if (response.ok) throw new SpotifyError(local
            ? 'The local sign-in service returned an unreadable response. Restart the app and reconnect.'
            : 'Spotify returned an unreadable response. Try again shortly.', 502);
        }
      }
      return { response, data };
    } catch (error) {
      if (error instanceof SpotifyError) throw error;
      if (controller.signal.aborted) {
        throw new SpotifyError(local
          ? 'The local Spotify sign-in request timed out. Start a new connection and try again.'
          : 'The Spotify request timed out. Check your connection and try again.');
      }
      throw new SpotifyError(local
        ? 'The app could not reach its local sign-in service. Make sure ./run.sh is running, then reconnect.'
        : 'Your browser could not reach Spotify. Check for a blocked request, VPN, or connection problem.');
    } finally { clearTimeout(timer); }
  }
  async authorizationUrl(clientId: string): Promise<string> {
    if (!/^[a-f0-9]{32}$/i.test(clientId)) throw new Error('Enter a valid 32-character Spotify client ID.');
    if (!globalThis.crypto?.subtle) throw new Error('Spotify connection needs HTTPS or http://127.0.0.1.');
    const random = (length: number) => [...crypto.getRandomValues(new Uint8Array(length))]
      .map(n => n.toString(16).padStart(2, '0')).join('');
    const verifier = random(32), state = random(20);
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const challenge = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    this.storage.setItem(AUTH_KEY, JSON.stringify({ verifier, state, clientId, redirectUri: this.redirectUri, at: Date.now() }));
    const query = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: this.redirectUri,
      scope: 'playlist-modify-private', state, code_challenge_method: 'S256', code_challenge: challenge });
    return `https://accounts.spotify.com/authorize?${query}`;
  }
  private async tokens(body: URLSearchParams, clientId: string): Promise<void> {
    const epoch = this.epoch;
    const { response, data } = await this.fetchTimed('/api/spotify/token', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(body)),
    });
    if (epoch !== this.epoch) throw new SpotifyError('Spotify was disconnected. Connect again to continue.');
    if (!response.ok) {
      if (response.status === 400 || response.status === 401) this.disconnect();
      if (response.status === 404) throw new SpotifyError('The sign-in update needs a server restart. Stop ./run.sh, start it again, refresh the page, and reconnect.', 404);
      throw new SpotifyError(typeof data.detail === 'string' ? data.detail
        : 'Spotify authorization failed. Check your app settings and reconnect.', response.status);
    }
    if (typeof data.access_token !== 'string' || !data.access_token || !Number.isFinite(data.expires_in) || data.expires_in <= 0) {
      throw new SpotifyError('The sign-in service returned an invalid response. Restart the app and reconnect.', 502);
    }
    const refresh = data.refresh_token || this.token?.refresh;
    if (typeof refresh !== 'string') throw new SpotifyError('Spotify did not return a refresh token. Reconnect your account.');
    this.token = { access: data.access_token, refresh, expires: Date.now() + data.expires_in * 1000, clientId };
    this.storage.setItem(TOKEN_KEY, JSON.stringify(this.token));
  }
  async finishAuthorization(url: URL): Promise<void> {
    const pending = JSON.parse(this.storage.getItem(AUTH_KEY) || 'null');
    this.storage.removeItem(AUTH_KEY);
    if (!pending || !url.searchParams.get('state') || url.searchParams.get('state') !== pending.state
      || Date.now() - pending.at > 600_000 || pending.redirectUri !== this.redirectUri) {
      throw new SpotifyError('The Spotify login session is missing or expired. Start the connection again.');
    }
    if (url.searchParams.has('error')) throw new SpotifyError('Spotify access was declined. You can keep using discovery without connecting.');
    const code = url.searchParams.get('code');
    if (!code) throw new SpotifyError('Spotify did not return an authorization code.');
    await this.tokens(new URLSearchParams({ grant_type: 'authorization_code', code,
      redirect_uri: pending.redirectUri, client_id: pending.clientId, code_verifier: pending.verifier }), pending.clientId);
  }
  private async refresh(): Promise<void> {
    if (this.refreshing) return this.refreshing;
    if (!this.token) throw new SpotifyError('Connect Spotify first.');
    const token = this.token;
    this.refreshing = this.tokens(new URLSearchParams({ grant_type: 'refresh_token',
      refresh_token: token.refresh, client_id: token.clientId }), token.clientId).finally(() => { this.refreshing = null; });
    return this.refreshing;
  }
  private async request(path: string, options: RequestInit = {}, retry = true): Promise<any> {
    if (!this.token) throw new SpotifyError('Connect Spotify to use this feature.');
    if (Date.now() >= this.token.expires - 30_000) await this.refresh();
    if (!this.token) throw new SpotifyError('Spotify was disconnected. Connect again to continue.');
    const { response, data } = await this.fetchTimed(`https://api.spotify.com/v1${path}`, {
      ...options, headers: { 'Content-Type': 'application/json', ...options.headers, Authorization: `Bearer ${this.token!.access}` },
    });
    if (response.status === 401 && retry) { await this.refresh(); return this.request(path, options, false); }
    if (response.status === 429) throw new SpotifyError(`Spotify is limiting requests. Try again in ${response.headers.get('Retry-After') || 'a few'} seconds.`, 429);
    if (response.status === 403) throw new SpotifyError('Spotify denied access. Check your app allowlist, app-owner Premium subscription, and requested permissions.', 403);
    if (!response.ok) throw new SpotifyError(`Spotify returned an error (${response.status}). Try again or reconnect.`, response.status);
    return data;
  }
  async search(query: string, offset = 0): Promise<{ tracks: SpotifyTrack[]; more: boolean }> {
    if (!query.trim()) return { tracks: [], more: false };
    if (!Number.isInteger(offset) || offset < 0 || offset > 1000) throw new Error('Invalid search offset.');
    const params = new URLSearchParams({ q: query.trim().slice(0, 200), type: 'track', limit: '10', offset: String(offset) });
    const data = await this.request(`/search?${params}`);
    return { tracks: (data.tracks?.items || []).filter((t: SpotifyTrack) => t && /^[A-Za-z0-9]{22}$/.test(t.id)),
      more: Boolean(data.tracks?.next) && offset < 1000 };
  }
  async resolve(song: Song): Promise<SpotifyTrack | undefined> {
    if (song.spotify) return song.spotify;
    const artist = song.artist.split(/ feat\.? | featuring | and | with /i)[0];
    const safe = (text: string) => text.replace(/["\\]/g, ' ');
    const { tracks } = await this.search(`track:"${safe(song.title)}" artist:"${safe(artist)}"`);
    return matchTrack(song, tracks);
  }
  get pendingPlaylist(): PendingPlaylist | null {
    try {
      const value = JSON.parse(this.storage.getItem(PLAYLIST_KEY) || 'null');
      return value && /^[A-Za-z0-9]{22}$/.test(value.id) && Array.isArray(value.uris) ? value : null;
    } catch { return null; }
  }
  async savePlaylist(name: string, uris: string[]): Promise<{ url: string; count: number }> {
    const unique = [...new Set(uris)];
    if (!name.trim() || name.length > 100) throw new Error('Use a playlist name between 1 and 100 characters.');
    if (!unique.length || unique.length > 50 || unique.some(uri => !/^spotify:track:[A-Za-z0-9]{22}$/.test(uri))) {
      throw new Error('Choose between 1 and 50 matched Spotify tracks.');
    }
    let pending = this.pendingPlaylist;
    if (!pending) {
      let playlist;
      try {
        playlist = await this.request('/me/playlists', { method: 'POST', body: JSON.stringify({
          name: name.trim(), public: false, description: 'A soundtrack discovered with Resonance.',
        }) });
      } catch (error) {
        if (error instanceof SpotifyError && error.status === 0) {
          throw new SpotifyError('The create request was interrupted. Check Spotify for an empty playlist before trying again.');
        }
        throw error;
      }
      if (!/^[A-Za-z0-9]{22}$/.test(playlist.id)) throw new SpotifyError('Spotify returned an invalid playlist.');
      pending = { id: playlist.id, name: name.trim(), uris: unique };
      // Persist before adding songs. A retry finishes this playlist rather than creating another.
      this.storage.setItem(PLAYLIST_KEY, JSON.stringify(pending));
    }
    // Replace is idempotent: retrying after a timeout cannot duplicate tracks.
    await this.request(`/playlists/${pending.id}/items`, { method: 'PUT', body: JSON.stringify({ uris: pending.uris }) });
    this.storage.removeItem(PLAYLIST_KEY);
    return { url: `https://open.spotify.com/playlist/${pending.id}`, count: pending.uris.length };
  }
}
