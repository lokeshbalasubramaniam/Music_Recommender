import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearProfile, NOTES_LIMIT, PROFILE_KEY, readProfiles, seedFromSpotify, validateProfile, writeProfile } from '../.test-build/moodProfiles.js';

function store() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}
function profile(mood = 'Calm') {
  return { mood, tracks: ['A', 'B', 'C'].map((letter, index) => ({ id: letter.repeat(22), title: `Song ${index}`, artist: 'An artist' })), notes: 'Gentle vocals and an unhurried pace.' };
}

test('an empty browser has no saved profiles and no storage warning', () => {
  assert.deepEqual(readProfiles(store()), { profiles: [], error: '' });
});

test('a saved three-song profile restores from storage after a fresh load', () => {
  const storage = store();
  const saved = writeProfile(storage, [], profile());
  assert.deepEqual(readProfiles(storage), { profiles: saved, error: '' });
  assert.deepEqual(saved, [profile()]);
});

test('editing a mood replaces its profile while preserving other moods', () => {
  const storage = store();
  let profiles = writeProfile(storage, [], profile());
  profiles = writeProfile(storage, profiles, profile('Happy'));
  const edited = { ...profile(), notes: 'Wordless vocals feel calm to me.', tracks: [...profile().tracks.slice(0, 2), { id: 'D'.repeat(22), title: 'Replacement', artist: 'Another artist' }] };
  profiles = writeProfile(storage, profiles, edited);
  assert.equal(profiles.length, 2);
  assert.deepEqual(readProfiles(storage).profiles.find(item => item.mood === 'Calm'), edited);
  assert.deepEqual(readProfiles(storage).profiles.find(item => item.mood === 'Happy'), profile('Happy'));
});

test('saving rejects fewer or more than three songs without replacing the saved profile', () => {
  const storage = store();
  const saved = writeProfile(storage, [], profile());
  for (const tracks of [[], profile().tracks.slice(0, 2), [...profile().tracks, { id: 'D'.repeat(22), title: 'Extra', artist: 'Artist' }]]) {
    assert.throws(() => writeProfile(storage, saved, { ...profile(), tracks }), /exactly three/);
    assert.deepEqual(readProfiles(storage).profiles, saved);
  }
});

test('duplicate Spotify IDs are rejected even when their display titles differ', () => {
  const storage = store();
  const tracks = profile().tracks;
  tracks[2] = { ...tracks[0], title: 'A different display title' };
  assert.throws(() => writeProfile(storage, [], { ...profile(), tracks }), /three different songs/);
  assert.equal(storage.getItem(PROFILE_KEY), null);
});

test('song identity, supported moods, and note length are validated', () => {
  for (const changes of [{ mood: 'invented' }, { notes: null }, { notes: 'x'.repeat(NOTES_LIMIT + 1) }, { tracks: [null, ...profile().tracks.slice(1)] }]) {
    assert.throws(() => validateProfile({ ...profile(), ...changes }));
  }
  for (const changes of [{ id: '../invalid' }, { title: '' }, { artist: ' ' }, { id: 123 }]) {
    const tracks = profile().tracks;
    tracks[0] = { ...tracks[0], ...changes };
    assert.throws(() => validateProfile({ ...profile(), tracks }), /valid Spotify song/);
  }
  assert.equal(validateProfile({ ...profile(), notes: 'x'.repeat(NOTES_LIMIT) }).notes.length, NOTES_LIMIT);
  assert.equal(validateProfile({ ...profile(), notes: '   ' }).notes, '');
});

test('clearing one mood preserves another and leaves Spotify credentials untouched', () => {
  const storage = store();
  storage.setItem('resonance.spotify', 'unrelated credentials');
  let profiles = writeProfile(storage, [], profile());
  profiles = writeProfile(storage, profiles, profile('Focused'));
  profiles = clearProfile(storage, profiles, 'Calm');
  assert.deepEqual(readProfiles(storage).profiles, [profile('Focused')]);
  clearProfile(storage, profiles, 'Focused');
  assert.equal(storage.getItem(PROFILE_KEY), null);
  assert.equal(storage.getItem('resonance.spotify'), 'unrelated credentials');
});

test('persistence whitelists display fields and user notes, dropping credentials and Spotify payloads', () => {
  const storage = store();
  const track = { id: 'D'.repeat(22), name: 'A song', artists: [{ name: 'An artist' }], album: { images: [{ url: 'https://example.com/image' }] }, uri: 'spotify:track:extra', access_token: 'secret' };
  assert.deepEqual(seedFromSpotify(track), { id: track.id, title: track.name, artist: 'An artist' });
  const input = { ...profile(), access_token: 'secret', tracks: profile().tracks.map(item => ({ ...item, album: 'discard', refresh_token: 'secret' })) };
  writeProfile(storage, [], input);
  const raw = storage.getItem(PROFILE_KEY);
  for (const unwanted of ['access_token', 'refresh_token', 'secret', 'album']) assert.equal(raw.includes(unwanted), false);
  assert.deepEqual(readProfiles(storage).profiles, [profile()]);
});

test('corrupt, unsupported, and duplicate-mood records return a warning without deleting data', () => {
  const storage = store();
  for (const raw of ['broken JSON', 'null', JSON.stringify({ version: 2, profiles: [] }),
    JSON.stringify({ version: 1, profiles: [profile(), profile()] }),
    JSON.stringify({ version: 1, profiles: [{ ...profile(), tracks: [] }] })]) {
    storage.setItem(PROFILE_KEY, raw);
    const loaded = readProfiles(storage);
    assert.deepEqual(loaded.profiles, []);
    assert.match(loaded.error, /could not be read/);
    assert.equal(storage.getItem(PROFILE_KEY), raw);
  }
  clearProfile(storage, [], 'Calm');
  assert.deepEqual(readProfiles(storage), { profiles: [], error: '' });
});

test('blocked reads and failed writes or clears produce explicit storage errors', () => {
  const storage = store();
  const saved = writeProfile(storage, [], profile());
  const unavailable = { ...storage,
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); },
    removeItem() { throw new Error('SecurityError'); },
  };
  assert.match(readProfiles(unavailable).error, /could not be read/);
  assert.throws(() => writeProfile(unavailable, saved, profile('Happy')), /could not be saved/);
  assert.throws(() => clearProfile(unavailable, saved, 'Calm'), /could not be cleared/);
  assert.deepEqual(readProfiles(storage).profiles, saved);
});
