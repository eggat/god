export const platforms = {
  nhentai: {
    label: 'N 站 · nhentai',
    url: code => 'https://nhentai.net/g/' + code + '/',
    covers: code => [snapshot('https://nhentai.net/g/' + code + '/')]
  },
  wnacg: {
    label: 'W 站 · Wnacg',
    url: code => 'https://www.wnacg.com/photos-slide-aid-' + code + '.html',
    covers: code => {
      const path = code.slice(-6, -2) + '/' + code.slice(-2);
      return [
        ...['img5', 'img4'].flatMap(host =>
          ['0001.webp', '001.webp', '0001.jpg', '001.jpg', '01.webp', '01.jpg'].map(
            file => 'https://' + host + '.qy0.ru/data/' + path + '/' + file
          )
        ),
        snapshot('https://www.wnacg.com/photos-slide-aid-' + code + '.html')
      ];
    }
  },
  jmcomic: {
    label: 'JM · 禁漫',
    url: code => 'https://18comic.vip/photo/' + code,
    covers: code => ['https://cdn-msp.jmcomic.me/media/albums/' + code + '.jpg']
  },
  pixiv: {
    label: 'P 站 · Pixiv',
    url: code => 'https://www.pixiv.net/artworks/' + code,
    covers: code => ['https://embed.pixiv.net/decorate.php?illust_id=' + code]
  }
};

function snapshot(url) {
  return 'https://image.thum.io/get/width/440/crop/520/noanimate/' + url;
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
