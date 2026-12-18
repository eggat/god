const allowedOrigins = new Set([
  'https://eggat.github.io',
  'http://127.0.0.1:8787',
  'http://localhost:8787'
]);

const sources = {
  nhentai: (code: string) => 'https://nhentai.net/api/v2/galleries/' + code,
  wnacg: (code: string) => 'https://www.wnacg.com/photos-index-aid-' + code + '.html',
  jmcomic: (code: string) => 'https://18comic.ink/album/' + code,
  pixiv: (code: string) => 'https://www.pixiv.net/ajax/illust/' + code + '?lang=zh-tw'
};

type Site = keyof typeof sources;
type Artwork = { title: string; covers: string[] };
const maximumSourceBytes = 2 * 1024 * 1024;

async function readSource(response: Response): Promise<string> {
  if (!response.body || Number(response.headers.get('content-length')) > maximumSourceBytes) {
    await response.body?.cancel();
    throw new Error('Unexpected source body');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > maximumSourceBytes) {
        await reader.cancel();
        throw new Error('Source body exceeded limit');
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

function cleanTitle(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 320);
}

function htmlTitle(raw: string | undefined): string {
  if (!raw) return '';
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return cleanTitle(raw.replace(/&(amp|lt|gt|quot|apos|nbsp|#\d{1,7}|#x[\da-f]{1,6});/gi, (_, token: string) => {
    if (!token.startsWith('#')) return entities[token.toLowerCase()];
    const hexadecimal = token[1].toLowerCase() === 'x';
    const code = hexadecimal ? parseInt(token.slice(2), 16) : Number(token.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : '';
  }));
}

function attributes(tag: string): Record<string, string> {
  return Object.fromEntries(Array.from(tag.matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g),
    ([, name, double, single]) => [name.toLowerCase(), double ?? single]));
}

function isJmAlbum(value: string, code: string): boolean {
  try {
    const url = new URL(value);
    return (url.origin === 'https://18comic.vip' || url.origin === 'https://18comic.ink') &&
      !url.username && !url.password &&
      url.pathname.match(/^\/album\/([1-9][0-9]{0,11})(?:\/[^/]+)?\/?$/)?.[1] === code;
  } catch {
    return false;
  }
}

function jmTitle(source: string, code: string): string {
  const html = source.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  const headEnd = html.search(/<\/head\s*>/i);
  const head = headEnd === -1 ? html : html.slice(0, headEnd);
  const identities: string[] = [];
  const metadata = new Map<string, string>();
  for (const [tag, name] of head.matchAll(/<(meta|link)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi)) {
    const attrs = attributes(tag);
    if (name.toLowerCase() === 'meta') {
      const property = (attrs.property || attrs.name || '').toLowerCase();
      metadata.set(property, attrs.content || '');
      if (property === 'og:url') identities.push(attrs.content || '');
    } else if (attrs.rel?.toLowerCase().split(/\s+/).includes('canonical')) {
      identities.push(attrs.href || '');
    }
  }
  if (!identities.length || !identities.every(url => isJmAlbum(url, code))) return '';

  for (const [, , attrs, heading] of html.matchAll(/<(h[1-6])\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/\1\s*>/gi)) {
    if (attributes(attrs).id === 'book-name') {
      const title = htmlTitle(heading.replace(/<[^>]*>/g, ''));
      if (title) return title;
    }
  }
  return htmlTitle(metadata.get('og:title')) || htmlTitle(metadata.get('twitter:title'));
}

async function readArtwork(site: Site, code: string, response: Response): Promise<Artwork | null> {
  const type = response.headers.get('content-type')?.toLowerCase();
  if (site === 'nhentai' || site === 'pixiv') {
    if (!type?.startsWith('application/json')) return null;
    const data = JSON.parse(await readSource(response));
    if (site === 'pixiv') {
      if (data.error || String(data.body?.id) !== code) return null;
      // Pixiv and JM use predictable cover links in the browser.
      return { title: cleanTitle(data.body.title), covers: [] };
    }

    if (String(data.id) !== code) return null;
    const names = data.title;
    const title = cleanTitle(names?.pretty) || cleanTitle(names?.japanese) || cleanTitle(names?.english);
    const path = data.thumbnail?.path ?? data.cover?.path;
    const valid = typeof path === 'string' &&
      /^galleries\/[0-9]+\/(?:thumb|cover)\.(?:jpe?g|png|webp|gif|avif)(?:\.(?:webp|avif))?$/i.test(path);
    const covers = valid ? ['t1', 't2', 't3'].map(host => 'https://' + host + '.nhentai.net/' + path) : [];
    return { title, covers };
  }

  if (!type?.startsWith('text/html')) return null;
  const html = await readSource(response);
  if (/<title>\s*Just a moment|\/cdn-cgi\/challenge-platform\/.*?orchestrate|window\._cf_chl_opt/i.test(html)) {
    return null;
  }
  if (site === 'jmcomic') {
    return { title: jmTitle(html, code), covers: [] };
  }

  const image = html.match(/<div\b[^>]*\bclass=["'][^"']*\buwthumb\b[^"']*["'][^>]*>\s*(<img\b[^>]*>)/i)?.[1];
  if (!image) return null;
  const title = htmlTitle(html.match(/<h2\b[^>]*>([^<]+)<\/h2>/i)?.[1] ?? image.match(/\balt=["']([^"']+)/i)?.[1]);
  const cover = image.match(/\bsrc=["']([^"']+)["']/i)?.[1] || '';
  // Wnacg publishes both two-slash and four-slash protocol-relative URLs.
  const normalized = cover.replace(/^\/{2,}/, 'https://');
  const valid = /^https:\/\/t[0-9]{1,2}\.qy0\.ru\/data\/t\/[0-9]+\/[0-9]+\/[0-9]+\.(?:jpg|jpeg|webp|png|gif)$/i.test(normalized);
  return { title, covers: valid ? [normalized] : [] };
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

  function send(status: number, artwork?: Artwork) {
    if (status === 200) headers.set('Cache-Control', 'private, max-age=86400');
    if (status === 404) headers.set('Cache-Control', 'private, max-age=300');
    return new Response(JSON.stringify(artwork ?? { title: '', covers: [] }), { status, headers });
  }

  if (request.method !== 'GET') {
    headers.set('Allow', 'GET');
    return send(405);
  }

  const { searchParams } = new URL(request.url);
  const site = searchParams.get('site') as Site | null;
  const code = searchParams.get('code') ?? '';
  if (!site || !Object.hasOwn(sources, site) || !/^[1-9][0-9]{0,11}$/.test(code)) return send(400);

  try {
    const headers = site === 'jmcomic' ? {
      Accept: 'text/html',
      'User-Agent': 'NightRide/1.0 (+https://eggat.github.io/god/)'
    } : undefined;
    const response = await fetch(sources[site](code), {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(5000)
    });
    const challenge = response.headers.get('cf-mitigated') === 'challenge';
    if (!response.ok || challenge) {
      await response.body?.cancel();
      if (site === 'jmcomic' && response.status !== 404) {
        console.warn('JM metadata upstream response', { status: response.status, challenge });
      }
      return send(response.status === 404 ? 404 : 502);
    }
    const artwork = await readArtwork(site, code, response);
    if (site === 'jmcomic' && !artwork?.title) console.warn('JM metadata did not identify a work title');
    return artwork && (artwork.title || artwork.covers.length) ? send(200, artwork) : send(502);
  } catch (error) {
    if (site === 'jmcomic') {
      console.warn('JM metadata request failed', { reason: error instanceof Error ? error.name : 'unknown' });
    }
    return send(502);
  }
});
