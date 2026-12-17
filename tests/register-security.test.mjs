import assert from 'node:assert/strict';
import { test } from 'node:test';

let handle;
const endpoint = 'https://example.test/functions/v1/ride-register';
const project = 'https://database.example.test';
const validForm = { username: 'new_user', password: 'Ab3!xyZ8' };
const env = new Map();
globalThis.Deno = { serve(fn) { handle = fn; }, env };
await import('../supabase/functions/ride-register/index.ts');

function registration(body, headers = {}) {
  return new Request(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://eggat.github.io', ...headers },
    body: JSON.stringify(body)
  });
}

function configureModernKey() {
  env.clear();
  env.set('SUPABASE_URL', project);
  env.set('SUPABASE_SECRET_KEYS', JSON.stringify({ default: 'sb_secret_test_fixture' }));
}

test('password format and request validation run before privileged requests', async t => {
  const upstream = t.mock.method(globalThis, 'fetch');
  for (const password of ['Ab1!xyz', 'Abc1 Def', 'Abc1中文Def', 'A'.repeat(73), 'Abc1def!\n']) {
    assert.equal((await handle(registration({ ...validForm, password }))).status, 400);
  }
  assert.equal((await handle(registration(validForm, { Origin: 'https://untrusted.test' }))).status, 403);
  assert.equal((await handle(registration(validForm, { 'Content-Type': 'text/plain' }))).status, 400);
  assert.equal((await handle(registration({ ...validForm, extra: 'a'.repeat(5000) }))).status, 413);
  assert.equal((await handle(new Request(endpoint))).status, 405);
  assert.equal(upstream.mock.callCount(), 0);
});

test('quota denial and upstream errors fail closed', async t => {
  configureModernKey();
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json(false));
  const denied = await handle(registration(validForm));
  assert.equal(denied.status, 429);
  assert.equal(upstream.mock.callCount(), 1);
  assert.equal(new URL(upstream.mock.calls[0].arguments[0]).pathname, '/rest/v1/rpc/ride_reserve_registration');

  upstream.mock.mockImplementation(async () => Response.json({ unexpected: 'shape' }));
  assert.equal((await handle(registration(validForm))).status, 503);
  upstream.mock.mockImplementation(async () => { throw new TypeError('Connection failed'); });
  const failure = await handle(registration(validForm));
  assert.equal(failure.status, 503);
  assert.deepEqual(await failure.json(), { error: 'unavailable' });
});

test('only the account creation call receives the password, and secrets stay at the configured gateway', async t => {
  configureModernKey();
  const upstream = t.mock.method(globalThis, 'fetch', async url =>
    Response.json(url.pathname.startsWith('/rest/') ? true : { id: 'test-id' }));
  const response = await handle(registration({
    ...validForm,
    role: 'service_role',
    app_metadata: { is_admin: true }
  }));
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(upstream.mock.callCount(), 2);

  const [[quotaUrl, quotaRequest], [createUrl, createRequest]] =
    upstream.mock.calls.map(call => call.arguments);
  assert.equal(quotaUrl.origin, project);
  assert.equal(createUrl.origin, project);
  assert.equal(quotaUrl.pathname, '/rest/v1/rpc/ride_reserve_registration');
  assert.equal(createUrl.pathname, '/auth/v1/admin/users');
  assert.deepEqual(JSON.parse(quotaRequest.body), {});
  assert.deepEqual(JSON.parse(createRequest.body), {
    email: validForm.username + '@accounts.night-ride.invalid',
    password: validForm.password,
    email_confirm: true
  });
  for (const outgoing of [quotaRequest, createRequest]) {
    assert.equal(outgoing.redirect, 'error');
    assert.equal(outgoing.headers.get('apikey'), 'sb_secret_test_fixture');
    assert.equal(outgoing.headers.has('authorization'), false);
  }
});
