function adminHeaders(): Headers | null {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  const configuredKeys = Deno.env.get('SUPABASE_SECRET_KEYS');
  if (configuredKeys) {
    const key = JSON.parse(configuredKeys)?.default;
    if (typeof key === 'string' && key.startsWith('sb_secret_')) {
      headers.set('apikey', key);
      return headers;
    }
  }
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!legacy) return null;
  headers.set('apikey', legacy);
  headers.set('Authorization', 'Bearer ' + legacy);
  return headers;
}

Deno.serve(async request => {
  const origin = request.headers.get('Origin');
  const headers = {
    'Access-Control-Allow-Origin': 'https://eggat.github.io',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'Vary': 'Origin'
  };
  const json = (status: number, error = '') => new Response(JSON.stringify(error ? { error } : { ok: true }), { status, headers });
  if (origin && origin !== 'https://eggat.github.io') return json(403, 'unavailable');
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return json(405, 'unavailable');
  const contentType = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json' ||
      Number(request.headers.get('Content-Length')) > 4096 || !request.body) {
    return json(400, 'invalid_input');
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let input = '';
  let bytes = 0;
  let data;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4096) {
        await reader.cancel();
        return json(413, 'invalid_input');
      }
      input += decoder.decode(value, { stream: true });
    }
    data = JSON.parse(input + decoder.decode());
  } catch {
    return json(400, 'invalid_input');
  } finally {
    reader.releaseLock();
  }
  const username = data?.username;
  const password = data?.password;
  if (typeof username !== 'string' || !/^[a-z0-9_]{4,24}$/.test(username) ||
      typeof password !== 'string' || !/^[!-~]{8,72}$/.test(password)) {
    return json(400, 'invalid_input');
  }
  try {
    const base = new URL(Deno.env.get('SUPABASE_URL') || '');
    const outboundHeaders = adminHeaders();
    if (base.protocol !== 'https:' || !outboundHeaders) return json(503, 'unavailable');

    const signal = AbortSignal.timeout(8000);
    const post = (path: string, body: object) => fetch(new URL(path, base), {
      method: 'POST',
      headers: outboundHeaders,
      body: JSON.stringify(body),
      redirect: 'error',
      signal
    });
    const quota = await post('/rest/v1/rpc/ride_reserve_registration', {});
    if (!quota.ok) {
      await quota.body?.cancel();
      return json(503, 'unavailable');
    }
    const allowed = await quota.json();
    if (allowed === false) return json(429, 'registration_limit');
    if (allowed !== true) return json(503, 'unavailable');

    const created = await post('/auth/v1/admin/users', {
      email: username + '@accounts.night-ride.invalid',
      password,
      email_confirm: true
    });
    await created.body?.cancel();
    if (created.status === 429) return json(429, 'registration_limit');
    if ([400, 409, 422].includes(created.status)) return json(400, 'registration_failed');
    if (!created.ok) return json(503, 'unavailable');
    return json(201);
  } catch {
    return json(503, 'unavailable');
  }
});