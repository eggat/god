import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authClientOptions } from '../docs/assets/auth-client.mjs';

const projectUrl = 'https://ride-example.supabase.co';
const tokenUrl = projectUrl + '/auth/v1/token?grant_type=';
const session = { access_token: 'site-access', refresh_token: 'site-refresh', user: { id: 'example-user' } };
const oauthSession = { ...session, provider_token: 'provider-access', provider_refresh_token: 'provider-refresh' };

test('cleans previously saved provider tokens while preserving the existing login and PKCE verifier', t => {
  const storageKey = 'sb-ride-example-auth-token';
  const verifierKey = storageKey + '-code-verifier';
  const records = new Map([[storageKey, JSON.stringify(oauthSession)], [verifierKey, 'verifier']]);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: key => records.get(key), setItem: (key, value) => records.set(key, value) }
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  assert.deepEqual(authClientOptions(projectUrl).auth, { flowType: 'pkce', storageKey });
  assert.deepEqual(JSON.parse(records.get(storageKey)), session);
  assert.equal(records.get(verifierKey), 'verifier');
});

test('removes only third-party credentials from a successful PKCE exchange', async t => {
  const request = new Request(tokenUrl + 'pkce', { method: 'POST' });
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json(oauthSession));
  const fetchAuth = authClientOptions(projectUrl).global.fetch;

  const response = await fetchAuth(request);
  assert.equal(fetchMock.mock.calls[0].arguments[0], request);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), session);

  const passwordResponse = Response.json(session);
  fetchMock.mock.mockImplementation(async () => passwordResponse);
  assert.equal(await fetchAuth(tokenUrl + 'password'), passwordResponse);

  const errorResponse = Response.json({ message: 'Unauthorized' }, { status: 400 });
  fetchMock.mock.mockImplementation(async () => errorResponse);
  assert.equal(await fetchAuth(tokenUrl + 'pkce'), errorResponse);
});
