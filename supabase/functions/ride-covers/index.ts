const allowedOrigins = new Set([
  'https://eggat.github.io',
  'http://127.0.0.1:8787',
  'http://localhost:8787'
]);

async function nhentaiCovers(response: Response): Promise<string[]> {
  if (!response.headers.get('content-type')?.startsWith('application/json')) return [];
  const gallery = await response.json();
  const path = gallery.thumbnail?.path ?? gallery.cover?.path;
  if (typeof path !== 'string' || !/^galleries\/[0-9]+\/(?:thumb|cover)\.(?:jpe?g|png|webp|gif|avif)(?:\.(?:webp|avif))?$/i.test(path)) {
    return [];
  }
  return ['t1', 't2', 't3'].map(host => 'https://' + host + '.nhentai.net/' + path);
}

async function wnacgCovers(response: Response): Promise<string[]> {
  if (!response.headers.get('content-type')?.startsWith('text/html')) return [];
  const html = await response.text();
  const cover = html.match(/<div\b[^>]*\bclass=["'][^"']*\buwthumb\b[^"']*["'][^>]*>\s*<img\b[^>]*\bsrc=["']([^"']+)["']/i)?.[1];
  if (!cover) return [];
  // Wnacg publishes both two-slash and four-slash protocol-relative URLs.
  const normalized = cover.replace(/^\/{2,}/, 'https://');
  if (!/^https:\/\/t[0-9]{1,2}\.qy0\.ru\/data\/t\/[0-9]+\/[0-9]+\/[0-9]+\.(?:jpg|jpeg|webp|png|gif)$/i.test(normalized)) return [];
  return [normalized];
}

Deno.serve(async request => {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff'
  });
  const origin = request.headers.get('Origin');
  if (origin && !allowedOrigins.has(origin)) return new Response(null, { status: 403, headers });
  if (origin) headers.set('Access-Control-Allow-Origin', origin);

  function send(covers: string[], status = 200) {
    if (covers.length) headers.set('Cache-Control', 'public, max-age=86400');
    else if (status === 404) headers.set('Cache-Control', 'public, max-age=300');
    return new Response(JSON.stringify({ covers }), { status, headers });
  }

  if (request.method !== 'GET') {
    headers.set('Allow', 'GET');
    return send([], 405);
  }

  const { searchParams } = new URL(request.url);
  const site = searchParams.get('site');
  const code = searchParams.get('code') ?? '';
  if (!/^[1-9][0-9]{0,11}$/.test(code) || (site !== 'nhentai' && site !== 'wnacg')) return send([], 400);

  const source = site === 'nhentai'
    ? 'https://nhentai.net/api/v2/galleries/' + code
    : 'https://www.wnacg.com/photos-index-aid-' + code + '.html';

  try {
    const response = await fetch(source, { redirect: 'error', signal: AbortSignal.timeout(6000) });
    if (response.status === 404) return send([], 404);
    if (!response.ok || response.headers.get('cf-mitigated') === 'challenge') return send([], 502);
    const covers = await (site === 'nhentai' ? nhentaiCovers(response) : wnacgCovers(response));
    return covers.length ? send(covers) : send([], 502);
  } catch {
    return send([], 502);
  }
});
