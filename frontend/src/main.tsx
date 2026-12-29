import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { getConfig, getHealth, recommend } from './api';
import { MoodProfiles } from './components/MoodProfiles';
import { readProfiles, type Mood, type MoodProfile } from './moodProfiles';
import { artwork, songFromSpotify, SpotifyClient, trackLink } from './spotify';
import type { Config, Health, Mode, RecommendationResponse, Song, SpotifyTrack } from './types';
import './styles.css';
import './extra.css';

function message(error: unknown): string { return error instanceof Error ? error.message : 'Something went wrong. Try again.'; }
function storedMix(): Song[] {
  try {
    const value = JSON.parse(sessionStorage.getItem('resonance.mix') || '[]');
    return Array.isArray(value) ? value.filter(s => s && typeof s.id === 'string' && typeof s.title === 'string'
      && typeof s.artist === 'string' && Array.isArray(s.moods) && Array.isArray(s.activities)).slice(0, 50) : [];
  } catch { return []; }
}
function storedProfiles(): MoodProfile[] {
  try { return readProfiles(localStorage).profiles; } catch { return []; }
}

function Modal({ title, eyebrow, onClose, children }: { title: string; eyebrow: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = ref.current!; dialog.showModal(); return () => dialog.close(); }, []);
  return <dialog ref={ref} onCancel={event => { event.preventDefault(); onClose(); }} aria-labelledby="dialog-title">
    <div className="dialog-heading"><span className="eyebrow">{eyebrow}</span><button className="icon-button" onClick={onClose} aria-label="Close dialog">×</button></div>
    <h2 id="dialog-title">{title}</h2>{children}
  </dialog>;
}

function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="empty-state"><span aria-hidden="true">♫</span><h3>{title}</h3><p>{children}</p></div>;
}

function SongCard({ song, index, added, onAdd, onRemove, onPlay }: {
  song: Song; index: number; added: boolean; onAdd: () => void; onRemove?: () => void; onPlay: () => void;
}) {
  const image = artwork(song.spotify);
  const link = song.spotify ? trackLink(song.spotify) : `https://open.spotify.com/search/${encodeURIComponent(song.title + ' ' + song.artist)}`;
  return <article className="track-card">
    <div className={`cover cover-tone-${index % 6} ${image ? 'has-art' : ''}`}>
      {image ? <img src={image} alt={`${song.spotify?.album?.name || song.title} album artwork`} loading="lazy" />
        : <><span className="cover-letter" aria-hidden="true">{song.title.charAt(0).toLowerCase()}.</span><span className="cover-caption">MOOD ARTWORK · RESONANCE</span></>}
      {song.spotify && <button className="play-button" onClick={onPlay} aria-label={`Listen to ${song.title}`}>▶</button>}
    </div>
    <div className="track-body"><h3 className="track-title">{song.title}</h3><p className="track-artist" title={song.artist}>{song.artist}</p>
      <p className="track-meta">{[song.genre, song.language !== 'None' ? song.language : song.vocals === 'instrumental' ? 'Instrumental' : 'Wordless vocals'].filter(Boolean).join(' · ')}</p>
      <div className="matched">{song.matched_terms.length ? `Matches: ${song.matched_terms.slice(0, 3).join(', ')}`
        : song.spotify && song.score === null ? 'Spotify catalog result' : song.moods.slice(0, 3).join(' · ')}</div>
      <details className="why"><summary>Why this track?</summary><p>{song.explanation}</p>
        {song.score !== null && <p>Text similarity: {song.score.toFixed(3)}. This is not a confidence or liking probability.</p>}</details>
      <div className="card-actions"><a href={link} target="_blank" rel="noopener noreferrer">{song.spotify ? 'Open Spotify ↗' : 'Find on Spotify ↗'}</a>
        <button className="add-button" disabled={added && !onRemove} onClick={onRemove || onAdd}
          aria-label={onRemove ? `Remove ${song.title} from mix` : `Add ${song.title} to mix`}>{onRemove ? '−' : added ? '✓' : '+'}</button></div>
    </div>
  </article>;
}

function App() {
  const [view, setView] = useState<'discover' | 'mix' | 'spotify' | 'moods'>('discover');
  const [config, setConfig] = useState<Config | null>(null);
  const [startupError, setStartupError] = useState('');
  const [health, setHealth] = useState<Health | null>(null);
  const [client, setClient] = useState<SpotifyClient | null>(null);
  const [connected, setConnected] = useState(false);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<Mode>('smart');
  const [profiles, setProfiles] = useState<MoodProfile[]>(storedProfiles);
  const [profileMood, setProfileMood] = useState<Mood | ''>('');
  const selectedProfile = profiles.find(profile => profile.mood === profileMood) || null;
  const [filters, setFilters] = useState({ genre: '', language: '', vocals: '', limit: 8 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<RecommendationResponse | null>(null);
  const [songs, setSongs] = useState<Song[]>([]);
  const [mix, setMix] = useState<Song[]>(storedMix);
  const [modal, setModal] = useState<'connect' | 'account' | 'about' | 'settings' | 'playlist' | 'player' | null>(null);
  const [clientId, setClientId] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resolved = useRef(new Map<string, SpotifyTrack | undefined>());
  const generation = useRef(0);
  const [search, setSearch] = useState('');
  const [searchSongs, setSearchSongs] = useState<Song[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [searchMore, setSearchMore] = useState(false);
  const [searchedQuery, setSearchedQuery] = useState('');
  const searchOffset = useRef(0);
  const searchGeneration = useRef(0);
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveUris, setSaveUris] = useState<string[]>([]);
  const [unmatched, setUnmatched] = useState<string[]>([]);
  const [playlistName, setPlaylistName] = useState('My Resonance Mix');
  const [saveError, setSaveError] = useState('');
  const [savedPlaylist, setSavedPlaylist] = useState<{ url: string; count: number } | null>(null);
  const [player, setPlayer] = useState<SpotifyTrack | null>(null);

  function notify(text: string, isError = false) {
    setNotice({ text, error: isError });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(null), isError ? 12_000 : 4500);
  }

  useEffect(() => {
    getHealth().then(setHealth).catch(() => setHealth(null));
    getConfig().then(async settings => {
      setConfig(settings);
      let savedId = '';
      try { savedId = localStorage.getItem('resonance.client-id') || ''; } catch { /* public ID is optional */ }
      setClientId(settings.spotify_client_id || savedId);
      const spotify = new SpotifyClient(settings.spotify_redirect_uri, sessionStorage);
      setClient(spotify);
      const callback = new URL(window.location.href);
      if (callback.searchParams.has('code') || callback.searchParams.has('error')) {
        history.replaceState({}, '', callback.pathname + callback.hash);
        try { await spotify.finishAuthorization(callback); notify('Spotify is connected. Your mix is ready.'); }
        catch (error) { notify(message(error), true); }
      }
      setConnected(spotify.connected);
    }).catch(error => setStartupError(message(error)));
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, []);

  useEffect(() => { try { sessionStorage.setItem('resonance.mix', JSON.stringify(mix)); } catch { /* Current mix stays in memory. */ } }, [mix]);

  function add(song: Song) {
    if (mix.some(item => item.id === song.id || (item.spotify && item.spotify.id === song.spotify?.id))) return;
    if (mix.length >= 50) { notify('Your mix can hold 50 tracks. Remove a track to add another.'); return; }
    setMix([...mix, song]); notify(`Added ${song.title} to your mix.`);
  }
  function addAll() {
    const next = [...mix];
    for (const song of songs) if (!next.some(t => t.id === song.id || (t.spotify && t.spotify.id === song.spotify?.id)) && next.length < 50) next.push(song);
    setMix(next); notify(`Added ${next.length - mix.length} tracks to your mix${next.length === 50 ? ' (50-track limit)' : ''}.`);
  }
  async function resolve(song: Song): Promise<Song> {
    if (!client?.connected || song.spotify) return song;
    if (!resolved.current.has(song.id)) resolved.current.set(song.id, await client.resolve(song));
    const track = resolved.current.get(song.id);
    return track ? { ...song, spotify: track } : song;
  }
  async function discover(event?: FormEvent, suggested?: string) {
    event?.preventDefault();
    const prompt = (suggested || query).trim();
    if (!prompt || busy) return;
    if (suggested) setQuery(suggested);
    const version = ++generation.current;
    setBusy(true); setError(''); setResult(null); setSongs([]);
    try {
      const response = await recommend(prompt, mode, filters, selectedProfile);
      setResult(response); setSongs(response.songs);
      if (client?.connected) {
        for (const song of response.songs) {
          if (version !== generation.current || !client.connected) break;
          try {
            const enriched = await resolve(song);
            if (version === generation.current) setSongs(current => current.map(item => item.id === enriched.id ? enriched : item));
          } catch (error) { notify(message(error), true); setConnected(client.connected); break; }
        }
      }
    } catch (error) { setError(message(error)); getHealth().then(setHealth).catch(() => {}); }
    finally { if (version === generation.current) setBusy(false); }
  }
  async function connect(event: FormEvent) {
    event.preventDefault(); if (!client) return;
    setAuthBusy(true); setAuthError('');
    try {
      const url = await client.authorizationUrl(clientId.trim());
      try { localStorage.setItem('resonance.client-id', clientId.trim()); } catch { /* optional public ID */ }
      window.location.assign(url);
    } catch (error) { setAuthError(message(error)); setAuthBusy(false); }
  }
  function disconnect() {
    client?.disconnect(); resolved.current.clear(); generation.current++; searchGeneration.current++;
    setConnected(false); setBusy(false); setSearchBusy(false); setSearchSongs([]); setSearchMore(false);
    setModal(null); notify('Spotify disconnected. Local discovery is still available.');
  }
  async function searchSpotify(event?: FormEvent, more = false) {
    event?.preventDefault();
    if (!client?.connected) { setModal('connect'); return; }
    const term = (more ? searchedQuery : search).trim();
    if (!term || searchBusy) return;
    const version = ++searchGeneration.current;
    setSearchBusy(true); setSearchError('');
    const offset = more ? searchOffset.current : 0;
    try {
      const found = await client.search(term, offset);
      if (version !== searchGeneration.current) return;
      setSearchSongs(previous => [...(more ? previous : []), ...found.tracks.map(songFromSpotify)]
        .filter((song, index, all) => all.findIndex(other => other.id === song.id) === index));
      setSearchMore(found.more); setSearchedQuery(term); searchOffset.current = offset + 10;
    } catch (error) { setSearchError(message(error)); setConnected(client.connected); }
    finally { if (version === searchGeneration.current) setSearchBusy(false); }
  }
  async function prepareSave() {
    if (!client?.connected) { setModal('connect'); return; }
    if (!mix.length) { notify('Add some tracks to your mix first.'); return; }
    setSaveError(''); setSaveBusy(true);
    try {
      if (client.pendingPlaylist) {
        setPlaylistName(client.pendingPlaylist.name); setSaveUris(client.pendingPlaylist.uris); setUnmatched([]);
      } else {
        const matched: Song[] = [];
        for (const song of mix) matched.push(await resolve(song));
        setMix(matched);
        setSaveUris([...new Set(matched.flatMap(song => song.spotify ? [song.spotify.uri] : []))]);
        setUnmatched(matched.filter(song => !song.spotify).map(song => song.title));
      }
      setModal('playlist');
    } catch (error) { notify(message(error), true); setConnected(client.connected); }
    finally { setSaveBusy(false); }
  }
  async function save(event: FormEvent) {
    event.preventDefault(); if (!client || saveBusy) return;
    setSaveBusy(true); setSaveError('');
    try {
      const saved = await client.savePlaylist(playlistName, saveUris);
      setSavedPlaylist(saved); setModal(null); notify(`Saved ${saved.count} tracks to your private Spotify playlist.`);
    } catch (error) { setSaveError(message(error)); setConnected(client.connected); }
    finally { setSaveBusy(false); }
  }
  function exportMix() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(mix, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'resonance-mix.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function play(track: SpotifyTrack) { setPlayer(track); setModal('player'); }
  function updateProfiles(next: MoodProfile[]) {
    setProfiles(next);
    if (!next.some(profile => profile.mood === profileMood)) setProfileMood('');
  }
  function cards(items: Song[], remove = false) {
    return items.map((song, index) => <SongCard key={song.id} song={song} index={index}
      added={mix.some(item => item.id === song.id || (item.spotify && item.spotify.id === song.spotify?.id))}
      onAdd={() => add(song)} onRemove={remove ? () => setMix(current => current.filter(item => item.id !== song.id)) : undefined}
      onPlay={() => song.spotify && play(song.spotify)} />);
  }
  const aiReady = health?.chat_ready && health.embeddings_ready;
  const pending = client?.pendingPlaylist;

  return <>
    <a className="skip-link" href="#main">Skip to discovery</a>
    <aside className="sidebar"><a className="brand" href="/" aria-label="Resonance home"><span className="brand-icon">≋</span> resonance<span className="green">.</span></a>
      <p className="nav-label">YOUR SOUNDSPACE</p><nav aria-label="Main navigation">
        {([['discover', '◈', 'Discover'], ['moods', '♡', 'Mood profiles'], ['mix', '♫', 'Your mix'], ['spotify', '◎', 'Search Spotify']] as const).map(([key, icon, label]) =>
          <button key={key} className={`nav-item ${view === key ? 'active' : ''}`} aria-current={view === key ? 'page' : undefined} onClick={() => setView(key)}><span aria-hidden="true">{icon}</span>{label}{key === 'mix' && <span className="count">{mix.length}</span>}</button>)}
      </nav><div className="sidebar-bottom"><div className="mini-wave" aria-hidden="true"><i/><i/><i/><i/><i/></div><h3>Less searching.<br/>More feeling.</h3><p>Your next favorite song starts with a few words.</p><button className="text-button" onClick={() => setModal('about')}>How it works ↗</button></div>
      <button className="sidebar-foot model-status" onClick={() => setModal('settings')}><span className={`status-dot ${aiReady ? '' : 'dim'}`}/>{aiReady ? 'Local AI is ready' : 'Check local AI setup'} ↗</button>
    </aside>
    <div className="workspace"><header className="topbar"><span className="breadcrumb">YOUR SOUND, UNDERSTOOD</span><button className="button outline" disabled={!client} onClick={() => { setAuthError(''); setModal(connected ? 'account' : 'connect'); }}><span className="spotify-mark" aria-hidden="true">◉</span>{connected ? 'Spotify connected' : 'Connect Spotify'}</button></header>
      <main id="main" tabIndex={-1}>
        {startupError && <div className="error-panel" role="alert">Could not load the app: {startupError} <button className="text-button" onClick={() => location.reload()}>Retry</button></div>}
        {view === 'discover' && <section className="view" id="discover-view"><div className="hero"><div className="hero-copy"><div className="eyebrow"><span/> MUSIC DISCOVERY, IN YOUR WORDS</div><h1>How does your<br/>world <em>sound today?</em></h1><p>A late-night drive. A little heartbreak. A fresh start.<br/>Tell us the feeling. Find your soundtrack.</p></div><div className="orbit-art" aria-hidden="true"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="orbit orbit-three"/><div className="record"><div className="record-label"><span>r.</span></div></div><span className="art-caption">TUNE INTO YOURSELF</span></div></div>
          <form className="prompt-panel" onSubmit={discover}><label htmlFor="prompt" className="prompt-label"><span aria-hidden="true">✧</span> What's the vibe?</label><textarea id="prompt" rows={2} maxLength={1000} value={query} onChange={e => setQuery(e.target.value)} placeholder="Something calm and dreamy for a rainy evening…" required/>
            <div className="profile-control"><label htmlFor="ranking-profile">Personalize with
              <select id="ranking-profile" value={selectedProfile?.mood || ''} disabled={busy || !config?.profile_personalization} onChange={event => setProfileMood(event.target.value as Mood | '')} aria-describedby="ranking-profile-help">
                <option value="">Off · prompt only</option>{profiles.map(profile => <option key={profile.mood} value={profile.mood}>{profile.mood} profile</option>)}
              </select></label>
              <p id="ranking-profile-help" className="muted">{config && !config.profile_personalization ? 'Restart ./run.sh and refresh to enable profile ranking.'
                : selectedProfile ? `${selectedProfile.mood} mood${selectedProfile.notes ? ' and your saved notes' : ' only'} contribute 25% of the similarity score. Your filters still apply.`
                : profiles.length ? 'Choose a saved mood to use its mood and your written notes. Selected songs remain reference examples.' : 'Save a mood profile to add your own preferences to ranking.'}</p>
            </div>
            <div className="prompt-bottom"><span className="input-hint">A mood, a moment, an artist. Start anywhere.</span><button type="submit" className="button primary" disabled={busy || !config}>{busy ? 'Finding your soundtrack…' : 'Find my soundtrack'} <span aria-hidden="true">↗</span></button></div></form>
          <div className="suggestions"><span>Or try</span>{[['⌘ Deep focus', 'Calm instrumental music for study and focus'], ['☾ Night drive', 'Energetic music for a late night drive'], ['☀ A fresh start', 'Happy energetic songs for a fresh morning'], ['♡ In my feelings', 'Sad songs for heartbreak and rain']].map(([label, prompt]) => <button key={label} disabled={busy || !config} onClick={() => discover(undefined, prompt)}>{label}</button>)}</div>
          <div className="profile-entry"><p><strong>What does a mood sound like to you?</strong>Save three example songs and a few words about your taste.</p><button className="button subtle" onClick={() => setView('moods')}>Set up a mood profile ↗</button></div>
          <section className="results-section" aria-labelledby="results-title"><div className="section-head"><div><div className="eyebrow small">A LITTLE MORE YOU</div><h2 id="results-title">{result ? 'Your kind of soundtrack' : 'Your soundtrack awaits'}</h2></div><button className="button subtle" disabled={!songs.length} onClick={addAll}>Add all to mix +</button></div>
            <div className="filters"><label>Method<select value={mode} onChange={e => setMode(e.target.value as Mode)} disabled={busy}><option value="smart">Smart · LangChain</option><option value="semantic">Embeddings only</option><option value="baseline">TF-IDF baseline</option></select></label>
              <label>Language<select value={filters.language} onChange={e => setFilters({ ...filters, language: e.target.value })}><option value="">Any language</option>{config?.languages.map(value => <option key={value}>{value}</option>)}</select></label>
              <label>Genre<select value={filters.genre} onChange={e => setFilters({ ...filters, genre: e.target.value })}><option value="">All genres</option>{config?.genres.map(value => <option key={value}>{value}</option>)}</select></label>
              <label>Vocals<select value={filters.vocals} onChange={e => setFilters({ ...filters, vocals: e.target.value })}><option value="">Any style</option><option value="instrumental">Instrumental only</option><option value="sung">With vocals</option></select></label>
              <label>Tracks<select value={filters.limit} onChange={e => setFilters({ ...filters, limit: Number(e.target.value) })}>{[6, 8, 12].map(n => <option key={n}>{n}</option>)}</select></label><button className="button subtle apply-filters" disabled={busy || !query.trim() || !config} onClick={() => discover()}>Apply filters ↗</button></div>
            <div aria-live="polite" aria-busy={busy}><p className="muted">{result ? `${songs.length} tracks · ${result.mode === 'smart' ? 'LangChain + local AI' : result.mode === 'semantic' ? 'Embedding search' : 'TF-IDF baseline'} · ${(result.elapsed_ms / 1000).toFixed(2)}s · ranked from ${result.catalog_size} hand-tagged songs` : `${config?.catalog_size || '…'} hand-tagged songs. One starting point: you.`}</p>
              {result && <div className="intent-tags">{[...result.preferences.moods, ...result.preferences.activities, result.preferences.genre, result.preferences.language, result.preferences.vocals, result.preferences.artist, ...result.preferences.excluded_genres.map(g => `exclude ${g}`), ...result.preferences.excluded_languages.map(l => `exclude ${l}`)].filter(Boolean).map((tag, i) => <span key={`${tag}-${i}`}>{tag}</span>)}</div>}
              {result && <p className="muted">{result.personalization ? `These results use your ${result.personalization.mood} profile · ${Math.round(result.personalization.weight * 100)}% mood and notes similarity, ${Math.round((1 - result.personalization.weight) * 100)}% prompt similarity. Selected Spotify songs were not analyzed.` : 'These results use no mood profile.'}</p>}
              {error && <div className="error-panel" role="alert">{error}<button className="text-button" onClick={() => { setMode('baseline'); setError(''); }}>Choose TF-IDF baseline</button></div>}
              {result?.warnings.map(warning => <p className="warning" key={warning}>{warning}</p>)}
              <div className="track-grid">{songs.length ? cards(songs) : <Empty title={busy ? 'Finding your kind of sound…' : result ? 'No tracks match yet.' : 'A few words. A whole new mood.'}>{busy ? 'Your local model is working. The first request may take a little longer.' : result ? 'Try a broader description or loosen a filter.' : 'Describe your moment above, or pick a vibe to discover your first tracks.'}</Empty>}</div>
            </div>
          </section>
        </section>}
        <div hidden={view !== 'moods'}><MoodProfiles client={client} connected={connected} onConnect={() => { setAuthError(''); setModal('connect'); }} onConnectionChange={setConnected} onProfilesChange={updateProfiles}/></div>
        {view === 'mix' && <section className="view"><div className="eyebrow">COLLECT THE FEELING</div><h1>Your mix<span className="green">.</span></h1><p className="lede">A little collection of tracks that feel like you. Kept in this tab.</p><div className="mix-toolbar"><button className="button primary" disabled={!mix.length || saveBusy} onClick={prepareSave}>{saveBusy ? 'Matching tracks…' : pending ? 'Finish Spotify playlist ↗' : 'Save playlist to Spotify ↗'}</button><button className="button outline" disabled={!mix.length} onClick={exportMix}>Export JSON ↓</button><button className="text-button" disabled={!mix.length || saveBusy} onClick={() => { setMix([]); setSavedPlaylist(null); }}>Clear mix</button></div>
          {savedPlaylist && <p className="muted" role="status">Saved {savedPlaylist.count} tracks. <a className="external-result" href={savedPlaylist.url} target="_blank" rel="noopener noreferrer">Open your private playlist ↗</a></p>}
          <div className="track-grid">{mix.length ? cards(mix, true) : <Empty title="Your next mix starts here.">Add tracks from Discover or Spotify search to collect your soundtrack.</Empty>}</div>
        </section>}
        {view === 'spotify' && <section className="view"><div className="eyebrow">KEEP EXPLORING</div><h1>Go a little <em>further.</em></h1><p className="lede">Search Spotify by song or artist and add something new to your mix.</p><form className="search-form" onSubmit={searchSpotify}><label className="sr-only" htmlFor="spotify-query">Song or artist</label><input id="spotify-query" placeholder="Search a song or artist…" maxLength={200} value={search} onChange={e => setSearch(e.target.value)} required/><button className="button primary" disabled={searchBusy || !client} type="submit">{searchBusy ? 'Searching…' : 'Search ↗'}</button></form>
          {!connected && <p className="muted">Connect your Spotify account to search its catalog.</p>}{searchError && <p className="error" role="alert">{searchError}</p>}
          <div className="track-grid" aria-busy={searchBusy}>{searchSongs.length ? cards(searchSongs) : <Empty title={searchedQuery ? 'No tracks found.' : 'There is more to discover.'}>{searchedQuery ? 'Try a different song title or artist.' : 'Search for a song or artist after connecting Spotify.'}</Empty>}</div>
          {searchMore && <button className="button outline load-more" disabled={searchBusy} onClick={() => searchSpotify(undefined, true)}>Load more tracks</button>}
        </section>}
        <footer><a className="footer-brand" href="/">resonance.</a><span>Music discovery for the way you feel.</span><button className="text-button" onClick={() => setModal('about')}>About the recommendations</button></footer>
      </main>
    </div>
    {notice && <div className={`notice ${notice.error ? 'error-notice' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.text}</div>}
    {modal === 'connect' && <Modal title="Bring your Spotify." eyebrow="MAKE IT YOURS" onClose={() => setModal(null)}><p>Connect to find real tracks, listen on Spotify, and save your mix as a private playlist.</p><form onSubmit={connect}><label htmlFor="client-id">Spotify app client ID</label><input id="client-id" value={clientId} onChange={e => setClientId(e.target.value)} placeholder="Your public client ID" pattern="[a-fA-F0-9]{32}" required autoComplete="off"/><p className="field-help">Use the public client ID from your <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener noreferrer">Spotify Developer Dashboard ↗</a>. No client secret is needed.</p><label htmlFor="redirect-uri">Add this exact redirect URI in your app settings</label><div className="copy-field"><input id="redirect-uri" readOnly value={client?.redirectUri || ''}/><button type="button" className="button subtle" onClick={() => navigator.clipboard.writeText(client?.redirectUri || '').then(() => notify('Redirect URI copied.')).catch(() => notify('Select and copy the redirect URI above.'))}>Copy</button></div><p className="field-help">Development apps require the app owner to have Spotify Premium and test users to be allowlisted. <a href="https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide" target="_blank" rel="noopener noreferrer">Setup requirements ↗</a></p>{authError && <p className="error" role="alert">{authError}</p>}<button className="button primary full" type="submit" disabled={authBusy}>{authBusy ? 'Connecting…' : 'Continue to Spotify ↗'}</button></form></Modal>}
    {modal === 'account' && <Modal title="You're in tune." eyebrow="SPOTIFY CONNECTED" onClose={() => setModal(null)}><p>Your Spotify tokens stay in this tab's session storage. Disconnect to remove the local tokens. You can also revoke access in your Spotify account settings.</p><button className="button outline" onClick={disconnect}>Disconnect Spotify</button></Modal>}
    {modal === 'about' && <Modal title="A feeling becomes a soundtrack." eyebrow="BEHIND THE MUSIC" onClose={() => setModal(null)}><ol className="steps"><li><strong>You describe the moment.</strong><p>A mood, an activity, an artist, or a genre.</p></li><li><strong>Local AI interprets your request.</strong><p>LangChain and Ollama extract preferences. Local MiniLM embeddings rank independently written catalog descriptions. Filters are applied separately. Comparison modes let you try embeddings alone or TF-IDF.</p></li><li><strong>You make it yours.</strong><p>Add tracks to your mix. Connect Spotify to resolve tracks, search its catalog, and save a private playlist.</p></li></ol><p className="field-help">Tags are subjective. Similarity is not a probability that you will like a song. Explanations quote catalog metadata, not audio analysis. Prompts go to your local backend and Ollama. Spotify receives song and artist searches when connected; its responses are not sent to the model.</p></Modal>}
    {modal === 'settings' && <Modal title="Your local sound engine." eyebrow="LOCAL AI SETUP" onClose={() => setModal(null)}><p>{health?.ollama_reachable ? 'Ollama is reachable.' : 'Ollama is not reachable yet.'} The TF-IDF baseline works without models.</p><ul className="setup-list"><li>{health?.chat_ready ? '✓' : '○'} Language model: {health?.chat_model || 'llama3.2:3b'}</li><li>{health?.embeddings_ready ? '✓' : '○'} Embeddings: {health?.embedding_model || 'all-minilm'}</li></ul><p className="field-help">Start Ollama, then run these commands in your terminal:</p><pre>ollama pull llama3.2:3b{'\n'}ollama pull all-minilm</pre><button className="button outline" onClick={() => getHealth().then(setHealth).catch(error => notify(message(error), true))}>Check again</button></Modal>}
    {modal === 'playlist' && <Modal title={pending ? 'Finish your soundtrack.' : 'Save your soundtrack.'} eyebrow="KEEP THIS FEELING" onClose={() => { if (!saveBusy) setModal(null); }}><form onSubmit={save}><label htmlFor="playlist-name">Playlist name</label><input id="playlist-name" maxLength={100} value={playlistName} readOnly={Boolean(pending)} onChange={e => setPlaylistName(e.target.value)} required/><p className="field-help">{pending ? `Finish adding ${pending.uris.length} tracks to the previously created playlist. No new playlist will be created.` : `${saveUris.length} matched Spotify tracks will be saved to a new private playlist.`}</p>{unmatched.length > 0 && <p className="warning">Not matched and excluded from saving: {unmatched.join(', ')}. You can find them manually using Spotify search.</p>}{saveUris.length === 0 && <p className="error">No tracks were matched. Search Spotify and add verified tracks to your mix first.</p>}{saveError && <p className="error" role="alert">{saveError}</p>}{pending && <p className="field-help"><a href={`https://open.spotify.com/playlist/${pending.id}`} target="_blank" rel="noopener noreferrer">View existing playlist ↗</a></p>}<button className="button primary full" type="submit" disabled={saveBusy || !saveUris.length}>{saveBusy ? 'Saving…' : pending ? 'Finish adding tracks ↗' : 'Create private playlist ↗'}</button></form></Modal>}
    {modal === 'player' && player && <Modal title={player.name} eyebrow="LISTEN ON SPOTIFY" onClose={() => setModal(null)}><iframe title={`Spotify player for ${player.name}`} src={`https://open.spotify.com/embed/track/${player.id}`} allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy"/><p className="field-help">Playback availability depends on Spotify, your account, and your region.</p></Modal>}
  </>;
}

createRoot(document.getElementById('root')!).render(<App/>);
