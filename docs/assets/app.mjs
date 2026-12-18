import { platforms, resolveCode, getArtwork, getCommunityJmTitle } from './locations.mjs?v=20261218-5';
import { connectBoard, pageSize } from './board.mjs?v=20261218-11';
import { mountAccount } from './account.mjs?v=20261218-12';

if (window.top !== window.self) {
  const open = document.createElement('a');
  open.href = new URL('.', location.href).href;
  open.target = '_blank';
  open.rel = 'noopener noreferrer';
  open.textContent = 'Open Heavenbound';
  document.body.replaceChildren(open);
  throw new Error('Heavenbound requires a top-level page');
}

const byId = id => document.getElementById(id);
const cards = byId('cards');
const filter = byId('filter');
const more = byId('more');
const addDialog = byId('add-dialog');
const addForm = byId('add-form');
const removeDialog = byId('remove-dialog');
let board;
let rows = [];
let revision = 0;
let lookupRevision = 0;
let removeId;
let toastTimer;

for (const id of ['lookup-site', 'add-site', 'filter']) {
  const select = byId(id);
  select.add(new Option(id === 'filter' ? 'All platforms' : 'Auto-detect', id === 'filter' ? '' : 'auto'));
  for (const [site, platform] of Object.entries(platforms)) select.add(new Option(platform.label, site));
}

const themeButton = byId('theme');
function updateTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  themeButton.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
  themeButton.setAttribute('aria-label', themeButton.title);
  themeButton.firstElementChild.textContent = dark ? '☀' : '☾';
}
updateTheme();
themeButton.addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('ride-theme', theme); } catch { /* Use the new theme for this page. */ }
  updateTheme();
});

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

function link(url, label) {
  const anchor = element('a', '', label);
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  return anchor;
}

function formCode(form) {
  const fields = new FormData(form);
  return resolveCode(fields.get('code'), fields.get('site'));
}

function notify(message) {
  const toast = byId('toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 4500);
}

const observer = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    observer.unobserve(entry.target);
    entry.target.loadArtwork();
  }
}, { rootMargin: '200px' });

function artworkCard(result, className, fallbackTitle = '') {
  const container = element('article', className);
  const meta = platforms[result.site].label + ' · #' + result.code;
  const cover = link(result.url, '');
  cover.className = 'cover';
  cover.setAttribute('aria-label', 'Open ' + meta);
  const placeholder = element('span', '', 'No cover available');
  cover.append(placeholder);
  const title = element('h3', '', fallbackTitle || 'Title unavailable');
  const body = element('div', className === 'card' ? 'card-body' : '');
  body.append(element('p', 'platform-name', meta), title);
  container.append(cover, body);

  function showCover(covers) {
    if (!container.isConnected || !covers.length) return;
    const image = new Image();
    image.alt = '';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    let index = 0;
    image.addEventListener('load', () => { placeholder.hidden = true; image.hidden = false; });
    image.addEventListener('error', () => {
      if (++index < covers.length) image.src = covers[index];
      else image.remove();
    });
    image.hidden = true;
    cover.append(image);
    image.src = covers[0];
  }

  cover.loadArtwork = async () => {
    const isJm = result.site === 'jmcomic';
    let sourceTitle = '';
    const community = isJm && !fallbackTitle
      ? getCommunityJmTitle(result.code).then(value => {
          if (!sourceTitle && value && container.isConnected) title.textContent = value;
        })
      : null;
    if (isJm) showCover(platforms.jmcomic.covers(result.code));

    const artwork = await getArtwork(result.site, result.code);
    if (container.isConnected && artwork.title) {
      sourceTitle = artwork.title;
      title.textContent = sourceTitle;
    }
    if (!isJm) showCover(artwork.covers);
    await community;
  };
  return { container, cover, body, title };
}

const lookup = byId('lookup');
lookup.addEventListener('submit', event => {
  event.preventDefault();
  const output = byId('lookup-result');
  const status = byId('lookup-status');
  const current = ++lookupRevision;
  status.textContent = '';
  output.replaceChildren();
  try {
    const result = formCode(lookup);
    const card = artworkCard(result, 'lookup-card');
    card.body.append(link(result.url, 'Open work ↗'));
    output.append(card.container);
    status.textContent = 'Looking up the work…';
    card.cover.loadArtwork().finally(() => { if (current === lookupRevision) status.textContent = ''; });
  } catch (error) {
    status.textContent = error.message;
  }
});

function requireAccount() {
  if (board?.account) return true;
  if (board?.mode === 'cloud') byId('account').click();
  else notify('Community picks are unavailable.');
  return false;
}

function recommendation(row) {
  const result = { ...row, url: platforms[row.site].url(row.code) };
  const card = artworkCard(result, 'card', row.title);
  observer.observe(card.cover);
  const actions = element('div', 'card-actions');
  const vote = element('button', 'secondary', (row.voted ? 'Voted ' : 'Vote to remove ') + row.votes + '/3');
  vote.disabled = row.voted;
  vote.addEventListener('click', async () => {
    if (!requireAccount()) return;
    vote.disabled = true;
    try {
      const result = await board.vote(row.id);
      if (result === 'rate_limited') {
        notify('Too many votes. Try again later.');
        return;
      }
      notify(result === 'removed' ? 'Pick removed.' : result === 'missing' ? 'This pick has already been removed.' :
        result === 'duplicate' ? 'You have already voted on this pick.' : 'Vote recorded.');
      await refresh();
    } catch {
      notify('Could not submit your vote. Try again.');
    } finally {
      if (vote.isConnected) vote.disabled = false;
    }
  });
  actions.append(link(result.url, 'Open ↗'), vote);
  if (board.admin) {
    const remove = element('button', 'secondary', 'Remove pick');
    remove.addEventListener('click', () => {
      removeId = row.id;
      byId('remove-description').textContent = card.title.textContent + ' · #' + row.code;
      byId('remove-status').textContent = '';
      removeDialog.showModal();
    });
    actions.append(remove);
  }
  card.body.append(actions);
  return card.container;
}

function clearCards() {
  for (const cover of cards.querySelectorAll('.cover')) observer.unobserve(cover);
  cards.replaceChildren();
}

async function refresh(append = false) {
  if (!board?.list) return;
  const request = ++revision;
  more.disabled = true;
  try {
    const result = await board.list(filter.value || null, append ? rows.at(-1)?.id : null);
    if (request !== revision) return;
    const next = result.slice(0, pageSize);
    if (!append) clearCards();
    rows = append ? [...rows, ...next] : next;
    cards.append(...next.map(recommendation));
    if (!rows.length) cards.append(element('p', 'empty', 'No picks yet.'));
    more.hidden = result.length <= pageSize;
    byId('count').textContent = `${rows.length} ${rows.length === 1 ? 'pick' : 'picks'}`;
    byId('board-status').textContent = board.mode === 'local' ? 'Local preview' : '';
  } catch {
    if (request === revision) byId('board-status').textContent = 'Could not load picks. Try again later.';
  } finally {
    if (request === revision) more.disabled = false;
  }
}

byId('add').addEventListener('click', () => {
  if (!requireAccount()) return;
  addForm.reset();
  byId('add-code').value = byId('lookup-code').value;
  byId('add-site').value = byId('lookup-site').value;
  byId('add-status').textContent = '';
  addDialog.showModal();
  byId('add-code').focus();
});
byId('add-preview').append(element('label', '', 'Work title (if unavailable from the source)'));
byId('add-preview').firstElementChild.htmlFor = 'add-title';
const titleInput = element('input', '');
titleInput.id = 'add-title';
titleInput.maxLength = 200;
titleInput.placeholder = 'Title as shown on the source';
byId('add-preview').append(titleInput);
byId('close-dialog').addEventListener('click', () => addDialog.close());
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
  status.textContent = 'Checking work details…';
  try {
    const artwork = await getArtwork(result.site, result.code);
    const current = formCode(addForm);
    if (!addDialog.open || current.site !== result.site || current.code !== result.code) return;
    const title = artwork.title || titleInput.value.trim();
    if (!title) {
      status.textContent = 'The source could not provide a title. Enter it to continue.';
      titleInput.focus();
      return;
    }
    const added = await board.add(result.site, result.code, title);
    if (added === 'rate_limited') {
      status.textContent = 'Too many picks submitted. Try again later.';
      return;
    }
    if (added !== 'added') {
      status.textContent = 'This work is already in Community picks.';
      return;
    }
    addDialog.close();
    filter.value = '';
    notify('Pick added.');
    await refresh();
  } catch {
    status.textContent = 'Could not add the pick. Try again.';
  } finally {
    save.disabled = false;
  }
});

byId('cancel-remove').addEventListener('click', () => removeDialog.close());
byId('remove-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = byId('confirm-remove');
  button.disabled = true;
  try {
    const result = await board.remove(removeId);
    removeDialog.close();
    notify(result === 'removed' ? 'Pick removed.' : 'This pick has already been removed.');
    await refresh();
  } catch {
    byId('remove-status').textContent = 'Could not remove the pick. Sign in as an administrator.';
  } finally {
    button.disabled = false;
  }
});

filter.addEventListener('change', () => refresh());
more.addEventListener('click', () => refresh(true));
const demo = byId('demo-account');
demo.addEventListener('change', () => { board.setAccount(demo.value); refresh(); });

byId('board-status').textContent = 'Loading picks…';
try {
  board = await connectBoard();
  if (board.mode === 'off') {
    byId('board-status').textContent = 'Community picks are unavailable.';
  } else {
    if (board.mode === 'local') {
      demo.hidden = false;
      demo.value = board.account;
    } else {
      mountAccount(board);
      if (new URLSearchParams(location.search).has('error')) {
        notify('Sign-in did not finish. Try again.');
        history.replaceState(null, '', location.pathname);
      }
    }
    await refresh();
  }
} catch {
  byId('board-status').textContent = 'Community picks are unavailable.';
}
