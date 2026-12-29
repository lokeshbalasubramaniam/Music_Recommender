import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SpotifyClient, matchTrack, artwork } from '../.test-build/spotify.js';

const ID = '1234567890123456789012';
const CLIENT = 'a'.repeat(32);
function store() {
  const values = new Map();
  return { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}
function connected(storage) {
  storage.setItem('resonance.spotify', JSON.stringify({ access: 'test-access', refresh: 'test-refresh', expires: Date.now() + 600000, clientId: CLIENT }));
}
function json(data, status = 200, headers = {}) { return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } }); }

test('PKCE challenge and OAuth state are set; a forged callback never exchanges tokens', async () => {
  const storage = store(); let calls = 0;
  const client = new SpotifyClient('http://127.0.0.1:8000/', storage, async () => { calls++; return json({}); });
  const url = new URL(await client.authorizationUrl(CLIENT));
  assert.equal(url.origin, 'https://accounts.spotify.com');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(url.searchParams.get('state'));
  assert.equal(url.searchParams.get('scope'), 'playlist-modify-private');
  await assert.rejects(client.finishAuthorization(new URL('http://127.0.0.1:8000/?code=fake&state=wrong')), /missing or expired/);
  assert.equal(calls, 0);
});

test('valid OAuth callback uses the stored verifier and exact redirect URI', async () => {
  const storage = store(); const calls = [];
  const client = new SpotifyClient('http://127.0.0.1:8000/', storage, async (url, options) => {
    calls.push({ url, options }); return json({ access_token: 'access', refresh_token: 'refresh', expires_in: 3600 });
  });
  const auth = new URL(await client.authorizationUrl(CLIENT));
  const pending = JSON.parse(storage.getItem('resonance.oauth'));
  await client.finishAuthorization(new URL(`http://127.0.0.1:8000/?code=valid&state=${auth.searchParams.get('state')}`));
  assert.equal(client.connected, true);
  assert.equal(calls[0].url, '/api/spotify/token');
  assert.equal(calls[0].options.headers['Content-Type'], 'application/json');
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.code_verifier, pending.verifier);
  assert.equal(body.redirect_uri, 'http://127.0.0.1:8000/');
  assert.equal(body.code, 'valid');
  assert.equal(body.grant_type, 'authorization_code');
  assert.equal(storage.getItem('resonance.oauth'), null);
});

test('the default browser fetch receives the global context for sign-in and search', async () => {
  const original = globalThis.fetch;
  const requests = [];
  // Browser-native fetch checks its receiver. Node's fetch and arrow mocks do not.
  globalThis.fetch = function (url, options) {
    assert.equal(this, globalThis, 'Native browser fetch must not receive the SpotifyClient as this');
    requests.push(url);
    if (url === '/api/spotify/token') {
      return Promise.resolve(json({ access_token: 'browser-access', refresh_token: 'browser-refresh', expires_in: 3600 }));
    }
    return Promise.resolve(json({ tracks: { items: [], next: null } }));
  };
  try {
    const storage = store();
    const client = new SpotifyClient('http://127.0.0.1:8000/', storage);
    const auth = new URL(await client.authorizationUrl(CLIENT));
    await client.finishAuthorization(new URL(`http://127.0.0.1:8000/?code=valid&state=${auth.searchParams.get('state')}`));
    assert.equal(client.connected, true);
    assert.deepEqual(await client.search('Coldplay'), { tracks: [], more: false });
    assert.equal(requests.length, 2);
    assert.equal(requests[0], '/api/spotify/token');
    assert.ok(requests[1].startsWith('https://api.spotify.com/v1/search?'));
  } finally { globalThis.fetch = original; }
});

test('401 triggers one refresh; search respects the current ten-result maximum', async () => {
  const storage = store(); connected(storage); const calls = [];
  const client = new SpotifyClient('http://127.0.0.1:8000/', storage, async (url, options) => {
    calls.push({ url, options });
    if (url === '/api/spotify/token') return json({ access_token: 'new-access', expires_in: 3600 });
    if (calls.length === 1) return json({}, 401);
    return json({ tracks: { items: [], next: null } });
  });
  await client.search('Miles Davis');
  assert.equal(calls.length, 3);
  assert.equal(new URL(calls[0].url).searchParams.get('limit'), '10');
  assert.equal(calls[2].options.headers.Authorization, 'Bearer new-access');
  assert.deepEqual(JSON.parse(calls[1].options.body), { grant_type: 'refresh_token', refresh_token: 'test-refresh', client_id: CLIENT });
  assert.equal(JSON.parse(storage.getItem('resonance.spotify')).refresh, 'test-refresh');
});

test('rate limiting is surfaced without an automatic retry loop', async () => {
  const storage = store(); connected(storage); let calls = 0;
  const client = new SpotifyClient('', storage, async () => { calls++; return json({}, 429, { 'Retry-After': '12' }); });
  await assert.rejects(client.search('jazz'), /12 seconds/);
  assert.equal(calls, 1);
});

test('same title by a different artist is never silently substituted', () => {
  const candidates = [
    { id: ID, name: 'Happy', artists: [{ name: 'A cover artist' }] },
    { id: 'abcdefghijklmnopqrstuv', name: 'Happy', artists: [{ name: 'Pharrell Williams' }] },
  ];
  assert.equal(matchTrack({ title: 'Happy', artist: 'Pharrell Williams' }, candidates).id, 'abcdefghijklmnopqrstuv');
  assert.equal(matchTrack({ title: 'Happy', artist: 'Someone else' }, candidates), undefined);
  assert.equal(artwork({ album: { images: [{ url: 'javascript:alert(1)' }] } }), undefined);
});

test('band names containing and or ampersand retain their full identity', () => {
  const band = { id: ID, name: 'September', artists: [{ name: 'Earth, Wind & Fire' }] };
  assert.equal(matchTrack({ title: 'September', artist: 'Earth Wind and Fire' }, [band]), band);
  assert.equal(matchTrack({ title: 'September', artist: 'Earth Wind and Fire' }, [
    { ...band, artists: [{ name: 'Earth Wind' }] },
  ]), undefined);
});

test('partial playlist save retries the existing playlist with idempotent PUT', async () => {
  const storage = store(); connected(storage); const calls = []; let updates = 0;
  const client = new SpotifyClient('', storage, async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/me/playlists')) return json({ id: ID });
    if (++updates === 1) return json({}, 500);
    return json({ snapshot_id: 'saved' });
  });
  const uri = `spotify:track:${ID}`;
  await assert.rejects(client.savePlaylist('Study mix', [uri]), /500/);
  assert.equal(client.pendingPlaylist.id, ID);
  const result = await client.savePlaylist('Study mix', [uri]);
  assert.equal(calls.filter(c => c.options.method === 'POST').length, 1);
  assert.equal(calls.filter(c => c.options.method === 'PUT').length, 2);
  assert.ok(calls[1].url.endsWith(`/playlists/${ID}/items`));
  assert.deepEqual(JSON.parse(calls[0].options.body), { name: 'Study mix', public: false, description: 'A soundtrack discovered with Resonance.' });
  assert.equal(result.count, 1);
  assert.equal(client.pendingPlaylist, null);
});

test('invalid tracks cannot create a playlist; disconnect clears credentials', async () => {
  const storage = store(); connected(storage); let calls = 0;
  const client = new SpotifyClient('', storage, async () => { calls++; return json({}); });
  await assert.rejects(client.savePlaylist('Invalid mix', ['not-a-track']), /matched Spotify tracks/);
  assert.equal(calls, 0);
  client.disconnect();
  assert.equal(client.connected, false);
  assert.equal(storage.getItem('resonance.spotify'), null);
});

test('a refresh response cannot restore credentials after disconnect', async () => {
  const storage = store(); connected(storage);
  const token = JSON.parse(storage.getItem('resonance.spotify')); token.expires = 0;
  storage.setItem('resonance.spotify', JSON.stringify(token));
  let finish;
  const client = new SpotifyClient('', storage, () => new Promise(resolve => { finish = resolve; }));
  const request = client.search('jazz');
  client.disconnect();
  finish(json({ access_token: 'late-token', refresh_token: 'late-refresh', expires_in: 3600 }));
  await assert.rejects(request, /disconnected/);
  assert.equal(client.connected, false);
  assert.equal(storage.getItem('resonance.spotify'), null);
});

test('Spotify requests work without AbortSignal.timeout', async () => {
  const storage = store(); connected(storage); let requests = 0;
  const client = new SpotifyClient('', storage, async (url, options) => {
    requests++;
    assert.ok(options.signal instanceof AbortSignal);
    return json({ tracks: { items: [], next: null } });
  });
  const original = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout');
  Object.defineProperty(AbortSignal, 'timeout', { value: undefined, configurable: true });
  try {
    assert.deepEqual(await client.search('Coldplay'), { tracks: [], more: false });
    assert.equal(requests, 1);
  } finally { Object.defineProperty(AbortSignal, 'timeout', original); }
});

test('token relay failures preserve actionable messages and rejected grants clear credentials', async () => {
  for (const [status, detail] of [
    [400, 'The Spotify login code expired or was already used. Start a new Spotify connection.'],
    [401, 'Spotify rejected the client ID. Copy the Client ID and reconnect.'],
    [502, "The local server could not reach Spotify's token service."],
    [504, "Spotify's token service timed out."],
  ]) {
    const storage = store(); connected(storage);
    const token = JSON.parse(storage.getItem('resonance.spotify')); token.expires = 0;
    storage.setItem('resonance.spotify', JSON.stringify(token));
    const client = new SpotifyClient('', storage, async url => {
      assert.equal(url, '/api/spotify/token'); return json({ detail }, status);
    });
    await assert.rejects(client.search('jazz'), error => error.message === detail && error.status === status);
    assert.equal(client.connected, status >= 500);
  }
});

test('an old backend gives a restart instruction instead of a misleading client-ID error', async () => {
  const storage = store();
  const client = new SpotifyClient('http://127.0.0.1:8000/', storage, async () => json({ detail: 'Not Found' }, 404));
  const auth = new URL(await client.authorizationUrl(CLIENT));
  await assert.rejects(client.finishAuthorization(new URL(`http://127.0.0.1:8000/?code=valid&state=${auth.searchParams.get('state')}`)), /server restart/);
});

test('browser network failures distinguish local sign-in service from Spotify search', async () => {
  const storage = store();
  const client = new SpotifyClient('http://127.0.0.1:8000/', storage, async () => { throw new TypeError('Failed to fetch'); });
  const auth = new URL(await client.authorizationUrl(CLIENT));
  await assert.rejects(client.finishAuthorization(new URL(`http://127.0.0.1:8000/?code=valid&state=${auth.searchParams.get('state')}`)), /local sign-in service/);
  connected(storage);
  const searchClient = new SpotifyClient('', storage, async () => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(searchClient.search('jazz'), /browser could not reach Spotify/);
});

test('a timed-out token request reports a timeout and cancels its fetch', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const storage = store(); connected(storage);
  const token = JSON.parse(storage.getItem('resonance.spotify')); token.expires = 0;
  storage.setItem('resonance.spotify', JSON.stringify(token));
  const client = new SpotifyClient('', storage, async (url, options) => {
    assert.equal(url, '/api/spotify/token');
    return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
  });
  const request = client.search('jazz');
  context.mock.timers.tick(25_000);
  await assert.rejects(request, /local Spotify sign-in request timed out/);
});

test('the sign-in timeout remains active while reading the token response body', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const storage = store(); connected(storage);
  const token = JSON.parse(storage.getItem('resonance.spotify')); token.expires = 0;
  storage.setItem('resonance.spotify', JSON.stringify(token));
  const client = new SpotifyClient('', storage, async (url, options) => {
    const body = new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode('{'));
      options.signal.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')));
    } });
    return new Response(body, { headers: { 'Content-Type': 'application/json' } });
  });
  const request = client.search('jazz');
  await Promise.resolve();
  await Promise.resolve();
  context.mock.timers.tick(25_000);
  await assert.rejects(request, /local Spotify sign-in request timed out/);
});

test('an unreadable success response cannot mark Spotify as connected', async () => {
  const storage = store();
  const client = new SpotifyClient('http://127.0.0.1:8000/', storage,
    async () => new Response('not-json', { status: 200 }));
  const auth = new URL(await client.authorizationUrl(CLIENT));
  await assert.rejects(client.finishAuthorization(new URL(`http://127.0.0.1:8000/?code=valid&state=${auth.searchParams.get('state')}`)), /unreadable response/);
  assert.equal(client.connected, false);
});
