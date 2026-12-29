import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { recommend } from '../.test-build/api.js';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const filters = { genre: 'Jazz', language: '', vocals: 'instrumental', limit: 8 };
function json(body, status = 200) { return new Response(JSON.stringify(body), { status }); }

test('personalized requests transmit only mood and written notes, preserving prompt and filters', async () => {
  let payload;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/recommend');
    payload = JSON.parse(options.body);
    return json({ songs: [], personalization: { mood: 'Calm', weight: 0.25 } });
  };
  const profile = { mood: 'Calm', notes: 'Gentle and unhurried', tracks: [{ id: 'A'.repeat(22), title: 'Private title', artist: 'Private artist' }], access_token: 'do not send' };
  const result = await recommend('music for reading', 'baseline', filters, profile);
  assert.deepEqual(payload, { query: 'music for reading', mode: 'baseline', limit: 8, genre: 'Jazz', language: null, vocals: 'instrumental', profile: { mood: 'Calm', notes: 'Gentle and unhurried' } });
  assert.deepEqual(result.personalization, { mood: 'Calm', weight: 0.25 });
  for (const value of ['tracks', 'Private title', 'Private artist', 'access_token', 'do not send']) assert.equal(JSON.stringify(payload).includes(value), false);
});

test('turning personalization off sends the original request without a profile field', async () => {
  const payloads = [];
  globalThis.fetch = async (_url, options) => { payloads.push(JSON.parse(options.body)); return json({ songs: [] }); };
  await recommend('reading', 'semantic', filters);
  await recommend('reading', 'semantic', filters, null);
  assert.deepEqual(payloads[0], payloads[1]);
  assert.equal(Object.hasOwn(payloads[0], 'profile'), false);
});

test('an old backend gives a restart instruction when it rejects the profile field', async () => {
  globalThis.fetch = async () => json({ detail: [{ type: 'extra_forbidden', loc: ['body', 'profile'] }] }, 422);
  await assert.rejects(recommend('reading', 'baseline', filters, { mood: 'Calm', notes: '', tracks: [] }), /Restart \.\/run\.sh/);
});

test('profile embedding failures remain errors instead of falling back silently', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return json({ detail: 'Could not retrieve embeddings. Start Ollama.' }, 503); };
  await assert.rejects(recommend('reading', 'smart', filters, { mood: 'Calm', notes: 'gentle', tracks: [] }), /Start Ollama/);
  assert.equal(calls, 1);
});
