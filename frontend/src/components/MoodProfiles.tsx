import { useEffect, useRef, useState, type FormEvent } from 'react';
import { clearProfile, MOODS, NOTES_LIMIT, readProfiles, seedFromSpotify, writeProfile } from '../moodProfiles';
import type { Mood, MoodProfile, ProfileStorage } from '../moodProfiles';
import { trackLink } from '../spotify';
import type { SpotifyClient } from '../spotify';
import type { SpotifyTrack } from '../types';
import './moodProfiles.css';

function browserStorage(): ProfileStorage {
  // Accessing localStorage itself can throw when the browser blocks persistence.
  return {
    getItem: key => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
    removeItem: key => window.localStorage.removeItem(key),
  };
}
function blank(mood: Mood): MoodProfile { return { mood, tracks: [], notes: '' }; }
function message(error: unknown) { return error instanceof Error ? error.message : 'Something went wrong. Try again.'; }

export function MoodProfiles({ client, connected, onConnect, onConnectionChange, onProfilesChange }: {
  client: SpotifyClient | null; connected: boolean; onConnect: () => void; onConnectionChange: (connected: boolean) => void;
  onProfilesChange: (profiles: MoodProfile[]) => void;
}) {
  const [storage] = useState(browserStorage);
  const [initial] = useState(() => readProfiles(storage));
  const [profiles, setProfiles] = useState(initial.profiles);
  const [mood, setMood] = useState<Mood>(initial.profiles[0]?.mood || 'Calm');
  const [drafts, setDrafts] = useState<Partial<Record<Mood, MoodProfile>>>({});
  const [storageError, setStorageError] = useState(initial.error);
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');
  const [searched, setSearched] = useState('');
  const [results, setResults] = useState<SpotifyTrack[]>([]);
  const [busy, setBusy] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [more, setMore] = useState(false);
  const offset = useRef(0);
  const generation = useRef(0);
  const saved = profiles.find(profile => profile.mood === mood);
  const draft = drafts[mood] || saved || blank(mood);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved || blank(mood));

  useEffect(() => {
    generation.current++;
    setBusy(false); setResults([]); setMore(false);
    if (connected) setSearchError('');
    return () => { generation.current++; };
  }, [client, connected, mood]);

  useEffect(() => { setSearched(''); setSearchError(''); setQuery(''); }, [mood]);

  function edit(profile: MoodProfile) {
    setDrafts(current => ({ ...current, [profile.mood]: profile }));
    setStatus('');
  }

  async function search(event?: FormEvent, loadMore = false) {
    event?.preventDefault();
    if (!client?.connected) { onConnect(); return; }
    const term = (loadMore ? searched : query).trim();
    if (!term || busy) return;
    const version = ++generation.current;
    const pageOffset = loadMore ? offset.current : 0;
    setBusy(true); setSearchError('');
    if (!loadMore) { setResults([]); setMore(false); setSearched(term); }
    try {
      const found = await client.search(term, pageOffset);
      if (version !== generation.current) return;
      setResults(current => [...(loadMore ? current : []), ...found.tracks]
        .filter((track, index, all) => all.findIndex(item => item.id === track.id) === index));
      setMore(found.more); offset.current = pageOffset + 10;
    } catch (error) {
      if (version !== generation.current) return;
      setSearchError(message(error)); onConnectionChange(client.connected);
    } finally { if (version === generation.current) setBusy(false); }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    try {
      const next = writeProfile(storage, profiles, draft);
      setProfiles(next);
      onProfilesChange(next);
      setDrafts(current => ({ ...current, [mood]: next.find(profile => profile.mood === mood)! }));
      setStorageError(''); setStatus(`${mood} profile saved in this browser.`);
    } catch (error) { setStorageError(message(error)); setStatus(''); }
  }

  function clear() {
    try {
      const next = clearProfile(storage, profiles, mood);
      setProfiles(next); onProfilesChange(next);
      setDrafts(current => ({ ...current, [mood]: blank(mood) }));
      setStorageError(''); setStatus(`${mood} profile cleared. Choose three songs to start again.`);
    } catch (error) { setStorageError(message(error)); setStatus(''); }
  }

  return <section className="view mood-profiles" aria-labelledby="mood-heading">
    <div className="eyebrow">START WITH YOUR SOUND</div>
    <h1 id="mood-heading">What does <em>your mood</em> sound like?</h1>
    <p className="lede">Choose three songs that capture a mood for you. A calm song for someone else might feel different to you.</p>
    <p className="profile-scope">In Discover, choose a saved profile to rank with its mood and your written notes. Your three songs stay as reference examples; their musical characteristics aren’t inferred.</p>
    <label className="mood-picker" htmlFor="profile-mood">1. Choose a mood
      <select id="profile-mood" value={mood} onChange={event => { setMood(event.target.value as Mood); setStatus(''); }}>
        {MOODS.map(item => <option key={item} value={item}>{item}{profiles.some(profile => profile.mood === item) ? ' · saved' : ''}</option>)}
      </select>
    </label>
    <div className="profile-columns">
      <section className="profile-search" aria-labelledby="profile-search-heading">
        <h2 id="profile-search-heading">2. Find your three songs</h2>
        <p className="muted">Search by song or artist. Use Open Spotify to check a track before choosing it.</p>
        {!connected ? <button className="button primary" disabled={!client} onClick={onConnect}>Connect Spotify to find songs ↗</button>
          : <form className="search-form" onSubmit={event => search(event)}>
            <label className="sr-only" htmlFor="profile-search">Song or artist for your mood profile</label>
            <input id="profile-search" value={query} maxLength={200} onChange={event => setQuery(event.target.value)} placeholder="Search a song or artist…" required />
            <button className="button primary" type="submit" disabled={busy || !query.trim()}>{busy ? 'Searching…' : 'Search ↗'}</button>
          </form>}
        {searchError && <p className="error" role="alert">{searchError}</p>}
        <div aria-busy={busy}>
          <p className="muted" role="status">{busy ? 'Searching Spotify…' : searched && !searchError ? `${results.length} results for “${searched}”` : ''}</p>
          {results.length > 0 && <ul className="profile-tracks" aria-label="Spotify song search results">{results.map(track => {
            const selected = draft.tracks.some(seed => seed.id === track.id);
            return <li key={track.id}><div className="profile-track-copy"><strong>{track.name}</strong><span>{track.artists.map(artist => artist.name).join(', ')}</span>
              <a href={trackLink(track)} target="_blank" rel="noopener noreferrer">Open Spotify ↗</a></div>
              <button className="button subtle" disabled={selected || draft.tracks.length >= 3} aria-label={selected ? `${track.name} selected` : `Select ${track.name} by ${track.artists.map(artist => artist.name).join(', ')}`}
                onClick={() => edit({ ...draft, tracks: [...draft.tracks, seedFromSpotify(track)] })}>{selected ? 'Selected ✓' : 'Select +'}</button></li>;
          })}</ul>}
          {!busy && searched && !results.length && !searchError && <p className="muted">No songs found. Try another title or artist.</p>}
        </div>
        {more && <button className="button outline load-more" disabled={busy} onClick={() => search(undefined, true)}>Load more songs</button>}
      </section>
      <form className="profile-editor" onSubmit={save} aria-labelledby="profile-selection-heading">
        <div className="section-head"><h2 id="profile-selection-heading">Your {mood.toLowerCase()} songs</h2><span className="profile-count" role="status">{draft.tracks.length} / 3 selected</span></div>
        {draft.tracks.length ? <ol className="profile-tracks selected-tracks">{draft.tracks.map(track => <li key={track.id}>
          <div className="profile-track-copy"><strong>{track.title}</strong><span>{track.artist}</span>
            <a href={`https://open.spotify.com/track/${track.id}`} target="_blank" rel="noopener noreferrer">Open Spotify ↗</a></div>
          <button className="icon-button" type="button" aria-label={`Remove ${track.title} from ${mood.toLowerCase()} profile`}
            onClick={() => edit({ ...draft, tracks: draft.tracks.filter(seed => seed.id !== track.id) })}>×</button>
        </li>)}</ol> : <p className="profile-placeholder">Your three examples will appear here. Search for a song to begin.</p>}
        <label htmlFor="profile-notes">3. What connects these songs for you? <span className="muted">(optional)</span></label>
        <textarea id="profile-notes" rows={3} maxLength={NOTES_LIMIT} value={draft.notes} onChange={event => edit({ ...draft, notes: event.target.value })}
          placeholder="For me, calm means gentle vocals and an unhurried pace…" aria-describedby="profile-note-count" />
        <p className="muted" id="profile-note-count">{draft.notes.length} / {NOTES_LIMIT} characters · Write this in your own words.</p>
        <div className="profile-actions"><button className="button primary" type="submit" disabled={draft.tracks.length !== 3 || !dirty}>Save {mood.toLowerCase()} profile</button>
          <button className="text-button" type="button" onClick={clear} disabled={!saved && !dirty && !storageError}>Clear this profile</button></div>
        <p className="muted">{dirty ? 'Unsaved changes. Save when your three songs are ready.' : saved ? 'Saved in this browser.' : 'Select three different songs to save.'}</p>
        {storageError && <p className="error" role="alert">{storageError}</p>}
        <p className="profile-status" role="status">{status}</p>
      </form>
    </div>
    <p className="muted profile-privacy">Saved on this device for this browser address, not to your Spotify account. Anyone using this browser can see these profiles. When you choose a profile in Discover, its mood and your notes go to the local recommendation service and, for Smart or embedding search, local Ollama. Saved song IDs, titles, and artists stay in the browser. Clear a profile above to remove its saved data.</p>
  </section>;
}
