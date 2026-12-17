import { createClient } from 'npm:@supabase/supabase-js@2.105.0';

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
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json') ||
      Number(request.headers.get('Content-Length')) > 4096 || !request.body) {
    return json(400, 'invalid_input');
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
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
      typeof password !== 'string' || password.length < 12 || new TextEncoder().encode(password).length > 72) {
    return json(400, 'invalid_input');
  }
  const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const url = Deno.env.get('SUPABASE_URL');
  if (!secret || !url) return json(503, 'unavailable');
  const client = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const quota = await client.rpc('ride_reserve_registration');
  if (quota.error) return json(503, 'unavailable');
  if (!quota.data) return json(429, 'registration_limit');
  const { error } = await client.auth.admin.createUser({
    email: username + '@accounts.night-ride.invalid',
    password,
    email_confirm: true
  });
  if (error) return json(400, 'registration_failed');
  return json(201);
});