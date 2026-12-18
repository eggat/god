import { supabaseUrl, supabasePublishableKey } from './config.mjs?v=20261218';

export const platforms = {
  nhentai: {
    label: 'N 站 · nhentai',
    url: code => 'https://nhentai.net/g/' + code + '/',
    covers: code => getArtwork('nhentai', code).then(artwork => artwork.covers)
  },
  wnacg: {
    label: 'W 站 · Wnacg',
    url: code => 'https://www.wnacg.com/photos-slide-aid-' + code + '.html',
    covers: code => getArtwork('wnacg', code).then(artwork => artwork.covers)
  },
  jmcomic: {
    label: 'JM · 禁漫',
    url: code => 'https://18comic.vip/photo/' + code,
    covers: code => ['cdn-msp', 'cdn-msp3'].map(
      host => 'https://' + host + '.18comic.vip/media/albums/' + code + '.jpg'
    )
  },
  pixiv: {
    label: 'P 站 · Pixiv',
    url: code => 'https://www.pixiv.net/artworks/' + code,
    covers: code => ['https://embed.pixiv.net/decorate.php?illust_id=' + code]
  }
};

// Multiple cards and a lookup can request the same title at the same time.
const pendingArtwork = new Map();
const artworkCode = /^[1-9][0-9]{0,11}$/;

export async function getArtwork(site, code) {
  if (!Object.hasOwn(platforms, site) || !artworkCode.test(code)) return { title: '', covers: [] };
  const key = site + ':' + code;
  if (!pendingArtwork.has(key)) {
    const pending = loadArtwork(site, code).finally(() => pendingArtwork.delete(key));
    pendingArtwork.set(key, pending);
  }
  return pendingArtwork.get(key);
}

async function loadArtwork(site, code) {
  const direct = site === 'jmcomic' || site === 'pixiv';
  const covers = direct ? platforms[site].covers(code) : [];
  const fallback = { title: '', covers };
  if (!supabaseUrl) return fallback;

  try {
    const request = new URL('/functions/v1/ride-covers', supabaseUrl);
    request.search = new URLSearchParams({ site, code, format: 'artwork' });
    const response = await fetch(request, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return fallback;
    const artwork = await response.json();
    return {
      title: typeof artwork.title === 'string' ? artwork.title : '',
      covers: direct || !Array.isArray(artwork.covers) ? covers : artwork.covers
    };
  } catch {
    return fallback;
  }
}

export async function getCommunityJmTitle(code) {
  if (!artworkCode.test(code) || !supabaseUrl || !supabasePublishableKey) return '';
  try {
    const response = await fetch(new URL('/rest/v1/rpc/ride_jm_title', supabaseUrl), {
      method: 'POST',
      headers: { apikey: supabasePublishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_code: code }),
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(4000)
    });
    if (!response.ok) return '';
    const title = await response.json();
    return typeof title === 'string' ? title : '';
  } catch {
    return '';
  }
}

const prefixes = new Map([
  ['N', 'nhentai'], ['NH', 'nhentai'], ['NHENTAI', 'nhentai'],
  ['W', 'wnacg'], ['WN', 'wnacg'], ['WNACG', 'wnacg'],
  ['JM', 'jmcomic'],
  ['P', 'pixiv'], ['PIXIV', 'pixiv']
]);

export function resolveCode(input, selected = 'auto') {
  const match = input.normalize('NFKC').trim().toUpperCase().match(/^([A-Z]+[\s#:_-]*)?(\d{1,12})$/);
  if (!match || (match[1] && !prefixes.has(match[1].replace(/[\s#:_-]+$/, '')))) {
    throw new Error('請輸入 1 至 12 位數字，或加上 N、W、JM、P 平台前綴。');
  }
  const code = match[2].replace(/^0+/, '');
  if (!code) throw new Error('請輸入大於 0 的車號。');
  const prefixed = match[1] && prefixes.get(match[1].replace(/[\s#:_-]+$/, ''));
  if (selected !== 'auto' && prefixed && selected !== prefixed) {
    throw new Error('車號前綴與選擇的平台不同，請選擇自動判斷或對應平台。');
  }
  const inferred = code.length >= 8 ? 'pixiv' : code.length === 7 ? 'jmcomic' : 'nhentai';
  const site = selected === 'auto' ? prefixed || inferred : selected;
  if (!Object.hasOwn(platforms, site)) throw new Error('請選擇有效的平台。');
  return { site, code, url: platforms[site].url(code) };
}
