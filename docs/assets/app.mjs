import { platforms, resolveCode } from './locations.mjs';
import { connectBoard, pageSize } from './board.mjs';

const byId = id => document.getElementById(id);
const theme = byId('theme');
const dialog = byId('add-dialog');
const addForm = byId('add-form');
const cards = byId('cards');
const boardStatus = byId('board-status');
const account = byId('account');
const demoAccount = byId('demo-account');
const filter = byId('filter');
const more = byId('more');
let board;
let rows = [];
let hasMore = false;
let revision = 0;
let toastTimer;

const previewJobs = new WeakMap();
const previewObserver = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    previewObserver.unobserve(target);
    previewJobs.get(target)?.();
    previewJobs.delete(target);
  }
}, { rootMargin: '200px' });

function replaceCards(...nodes) {
  for (const cover of cards.querySelectorAll('.cover')) previewObserver.unobserve(cover);
  cards.replaceChildren(...nodes);
}

for (const id of ['lookup-site', 'add-site', 'filter']) {
  const select = byId(id);
  select.add(new Option(id === 'filter' ? '所有平台' : '自動判斷', id === 'filter' ? '' : 'auto'));
  for (const [site, platform] of Object.entries(platforms)) select.add(new Option(platform.label, site));
}

function updateThemeButton() {
  const isDark = document.documentElement.dataset.theme === 'dark';
  const label = isDark ? '切換為淺色模式' : '切換為深色模式';
  theme.firstElementChild.textContent = isDark ? '☀' : '☾';
  theme.setAttribute('aria-label', label);
  theme.title = label;
}

updateThemeButton();
theme.addEventListener('click', () => {
  const value = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = value;
  try { localStorage.setItem('ride-theme', value); } catch { /* Keep theme for this page. */ }
  updateThemeButton();
});

function formCode(form) {
  const fields = new FormData(form);
  return resolveCode(fields.get('code'), fields.get('site'));
}

byId('lookup').addEventListener('submit', event => {
  event.preventDefault();
  const output = byId('lookup-status');
  try {
    const result = formCode(event.currentTarget);
    const link = externalLink(result.url, '直接開啟 ↗');
    output.replaceChildren('前往 ' + platforms[result.site].label + ' · ' + result.code + '　', link);
    window.open(result.url, '_blank', 'noopener,noreferrer');
  } catch (error) {
    output.textContent = error.message;
  }
});

function notify(message) {
  const toast = byId('toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 4500);
}

function make(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

function externalLink(url, label) {
  const link = make('a', '', label);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

async function thumbnail(link, getUrls, label) {
  let urls;
  try {
    urls = await getUrls();
  } catch {
    // Keep the linked cover placeholder when the source can't be read.
    return;
  }
  if (!link.isConnected || !Array.isArray(urls) || !urls.length) return;
  const image = new Image();
  let index = 0;
  image.alt = label + '作品縮圖';
  image.loading = 'lazy';
  image.decoding = 'async';
  image.referrerPolicy = 'no-referrer';
  image.style.visibility = 'hidden';
  image.addEventListener('load', () => {
    image.style.visibility = 'visible';
    link.firstElementChild.hidden = true;
  });
  image.addEventListener('error', () => {
    index++;
    if (index < urls.length) image.src = urls[index];
    else image.remove();
  });
  image.src = urls[0];
  link.append(image);
}

function cardFor(row) {
  const platform = platforms[row.site];
  const url = platform.url(row.code);
  const card = make('article', 'card');
  const cover = externalLink(url, '');
  cover.className = 'cover';
  cover.setAttribute('aria-label', '開啟 ' + platform.label + ' ' + row.code);
  cover.append(make('span', '', '縮圖暫無 · #' + row.code));
  previewJobs.set(cover, () => thumbnail(cover, () => platform.covers(row.code), platform.label + ' ' + row.code));
  previewObserver.observe(cover);
  const body = make('div', 'card-body');
  const actions = make('div', 'card-actions');
  const vote = make('button', 'secondary', (row.voted ? '已投票 ' : '不推薦 ') + row.votes + '/3');
  vote.type = 'button';
  vote.disabled = row.voted;
  vote.addEventListener('click', async () => {
    if (!board.account) {
      notify('請先登入 GitHub 再投票。');
      account.focus();
      return;
    }
    vote.disabled = true;
    try {
      const result = await board.vote(row.id);
      notify(result === 'removed' ? '這筆推薦已下架。' : result === 'missing' ?
        '這筆推薦已不在清單中。' : result === 'duplicate' ? '你已投過這筆推薦。' : '已送出不推薦。');
      await refresh();
    } catch {
      notify('投票失敗，請稍後再試。');
    } finally {
      if (vote.isConnected) vote.disabled = false;
    }
  });
  actions.append(externalLink(url, '開啟作品 ↗'), vote);
  body.append(make('p', 'platform-name', platform.label), make('h3', '', '#' + row.code),
    make('p', 'card-address', new URL(url).hostname), actions);
  card.append(cover, body);
  return card;
}

function showEmpty(title, hint) {
  const wrapper = make('div', 'empty');
  const lines = make('div');
  lines.append(make('strong', '', title));
  if (hint) lines.append(make('p', '', hint));
  wrapper.append(lines);
  replaceCards(wrapper);
}

async function refresh(append = false) {
  if (!board?.list) return;
  const request = ++revision;
  more.disabled = true;
  try {
    const incoming = await board.list(filter.value || null, append ? rows.at(-1)?.id : null);
    if (request !== revision) return;
    hasMore = incoming.length > pageSize;
    const next = incoming.slice(0, pageSize);
    rows = append ? [...rows, ...next] : next;
    if (rows.length) {
      if (append) cards.append(...next.map(cardFor));
      else cards.replaceChildren(...rows.map(cardFor));
    } else {
      showEmpty('目前沒有推薦', filter.value ? '可以切換平台，或新增一筆推薦。' : '按右上的 ＋ 新增第一筆推薦。');
    }
    byId('count').textContent = rows.length + ' 筆' + (hasMore ? '以上' : '');
    boardStatus.textContent = board.mode === 'local' ? '本機測試模式 · 使用右上角切換測試帳號。' : '';
  } catch {
    if (request !== revision) return;
    boardStatus.textContent = '推薦載入失敗，請重新整理頁面再試。';
  } finally {
    if (request === revision) {
      more.disabled = false;
      more.hidden = !hasMore;
    }
  }
}

byId('add').addEventListener('click', () => {
  if (!board?.add) {
    notify('推薦服務尚未連線。');
    return;
  }
  if (!board.account) {
    notify('請先登入 GitHub 再新增推薦。');
    account.focus();
    return;
  }
  addForm.reset();
  byId('add-code').value = byId('lookup-code').value;
  byId('add-site').value = byId('lookup-site').value;
  byId('add-status').textContent = '';
  dialog.showModal();
  byId('add-code').focus();
});

byId('close-dialog').addEventListener('click', () => dialog.close());
addForm.addEventListener('submit', async event => {
  event.preventDefault();
  const status = byId('add-status');
  const save = byId('save');
  let result;
  try { result = formCode(addForm); } catch (error) {
    status.textContent = error.message;
    return;
  }
  save.disabled = true;
  try {
    const added = await board.add(result.site, result.code);
    if (added === 'duplicate') {
      status.textContent = '這個平台的車號已經在推薦區。';
      return;
    }
    dialog.close();
    filter.value = '';
    notify('已加入推薦。');
    await refresh();
  } catch {
    status.textContent = '新增失敗，請稍後再試。';
  } finally {
    save.disabled = false;
  }
});

filter.addEventListener('change', () => refresh());
more.addEventListener('click', () => refresh(true));
demoAccount.addEventListener('change', () => {
  board.setAccount(demoAccount.value);
  refresh();
});
account.addEventListener('click', async () => {
  account.disabled = true;
  try {
    if (board.account) {
      await board.signOut();
      location.reload();
    } else await board.signIn();
  } catch {
    notify('登入狀態更新失敗，請稍後再試。');
  } finally {
    account.disabled = false;
  }
});

showEmpty('正在載入推薦');
try {
  board = await connectBoard();
  if (board.mode === 'off') {
    showEmpty('推薦服務尚未連線', '車號查詢已可使用。');
  } else {
    if (board.mode === 'local') {
      demoAccount.hidden = false;
      demoAccount.value = board.account;
    } else {
      account.hidden = false;
      account.textContent = board.account ? '登出' : '使用 GitHub 登入';
      if (board.account) account.title = '目前帳號 ' + board.account;
      const params = new URLSearchParams(location.search);
      if (params.has('error')) {
        notify('GitHub 登入未完成，請再試一次。');
        history.replaceState(null, '', location.pathname);
      }
    }
    await refresh();
  }
} catch {
  showEmpty('推薦服務目前無法連線', '請稍後重新整理。');
}
