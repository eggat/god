import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getCommunityJmTitle } from '../docs/assets/locations.mjs';
import { supabaseUrl, supabasePublishableKey } from '../docs/assets/config.mjs';

let handle;
globalThis.Deno = { serve(fn) { handle = fn; } };
await import('../supabase/functions/ride-covers/index.ts');
const endpoint = 'https://example.invalid/ride-covers?site=jmcomic&code=12345';
const jm = 'https://18comic.vip/album/12345';
const html = { 'Content-Type': 'text/html; charset=utf-8' };

test('returns a real work title only for matching metadata', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => new Response(
    '<head><meta property="og:url" content="' + jm + '"><meta name="twitter:title" content="Sample"></head>', { headers: html }));
  const response = await handle(new Request(endpoint));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).title, 'Sample');
  assert.equal(upstream.mock.calls[0].arguments[0], jm);
  assert.equal(upstream.mock.calls[0].arguments[1].redirect, 'error');

  upstream.mock.mockImplementation(async () => new Response(
    '<meta property="og:url" content="https://18comic.vip/album/999"><h1 id="book-name">Other work</h1>', { headers: html }));
  assert.equal((await handle(new Request(endpoint))).status, 502);
});

test('rejects upstream verification pages and large responses', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () =>
    new Response('<title>Just a moment...</title>', { headers: { ...html, 'cf-mitigated': 'challenge' } }));
  const response = await handle(new Request(endpoint));
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { title: '', covers: [] });

  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(2 * 1024 * 1024 + 1)); },
    cancel() { cancelled = true; }
  });
  upstream.mock.mockImplementation(async () => new Response(stream, { headers: html }));
  assert.equal((await handle(new Request(endpoint))).status, 502);
  assert.equal(cancelled, true);
});

test('rejects unsupported inputs before contacting an upstream', async t => {
  const upstream = t.mock.method(globalThis, 'fetch');
  assert.equal((await handle(new Request(endpoint, { headers: { Origin: 'https://untrusted.invalid' } }))).status, 403);
  assert.equal((await handle(new Request(endpoint.replace('12345', '0')))).status, 400);
  assert.equal(upstream.mock.callCount(), 0);
});

test('JM can read a public recommendation title before the account client loads', async t => {
  const fetchTitle = t.mock.method(globalThis, 'fetch', async () => Response.json('Community title'));
  assert.equal(await getCommunityJmTitle('0'), '');
  assert.equal(fetchTitle.mock.callCount(), 0);
  assert.equal(await getCommunityJmTitle('12345'), 'Community title');

  const [url, options] = fetchTitle.mock.calls[0].arguments;
  assert.equal(url.href, new URL('/rest/v1/rpc/ride_jm_title', supabaseUrl).href);
  assert.equal(options.headers.apikey, supabasePublishableKey);
  assert.equal(options.headers.Authorization, undefined);
  assert.equal(options.credentials, 'omit');
  assert.equal(options.redirect, 'error');
  assert.deepEqual(JSON.parse(options.body), { p_code: '12345' });

  fetchTitle.mock.mockImplementation(async () => Response.json(null));
  assert.equal(await getCommunityJmTitle('12345'), '');
});
