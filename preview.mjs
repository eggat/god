import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { platforms, resolveCode } from './docs/assets/locations.mjs';

const root = new URL('./docs/', import.meta.url);
const data = new URL('./.preview/', import.meta.url);
const host = '127.0.0.1';
const port = Number(process.env.PORT || 8787);
await mkdir(data, { recursive: true });
const db = new DatabaseSync(fileURLToPath(new URL('community.sqlite', data)));
db.exec(`
  pragma foreign_keys = on;
  create table if not exists recommendations (
    id integer primary key autoincrement,
    site text not null,
    code text not null,
    unique (site, code)
  );
  create table if not exists votes (
    recommendation_id integer not null references recommendations (id) on delete cascade,
    account text not null,
    primary key (recommendation_id, account)
  );
`);

const list = db.prepare(`
  select r.*, count(v.account) as votes, coalesce(max(v.account = ?), 0) as voted
  from recommendations r left join votes v on v.recommendation_id = r.id
  where (? = '' or r.site = ?) and (? = 0 or r.id < ?)
  group by r.id order by r.id desc limit 25
`);
const add = db.prepare('insert into recommendations (site, code) values (?, ?) on conflict (site, code) do nothing');
const existing = db.prepare('select id from recommendations where id = ?');
const insertVote = db.prepare('insert into votes values (?, ?) on conflict do nothing');
const deleteVote = db.prepare('delete from votes where recommendation_id = ? and account = ?');
const countVotes = db.prepare('select count(*) as count from votes where recommendation_id = ?');
const remove = db.prepare('delete from recommendations where id = ?');

function setVote(id, actor, voted) {
  db.exec('begin immediate');
  try {
    let result = { status: 'missing' };
    if (existing.get(id)) {
      let status = voted
        ? (insertVote.run(id, actor).changes ? 'voted' : 'duplicate')
        : (deleteVote.run(id, actor).changes ? 'unvoted' : 'not_voted');
      const votes = countVotes.get(id).count;
      if (status === 'voted' && votes >= 3) {
        remove.run(id);
        status = 'removed';
      }
      result = { status, votes };
    }
    db.exec('commit');
    return result;
  } catch (error) {
    db.exec('rollback');
    throw error;
  }
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

async function body(req) {
  let raw = '';
  for await (const part of req) {
    raw += part;
    if (raw.length > 1024) throw new Error('Body too large');
  }
  return JSON.parse(raw);
}

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/index.html', ['index.html', 'text/html']],
  ['/assets/styles.css', ['assets/styles.css', 'text/css']],
  ['/assets/account.css', ['assets/account.css', 'text/css']],
  ['/assets/favicon.svg', ['assets/favicon.svg', 'image/svg+xml']],
  ...['theme.js', 'app.mjs', 'board.mjs', 'locations.mjs', 'config.mjs', 'account.mjs', 'auth-client.mjs'].map(path =>
    ['/assets/' + path, ['assets/' + path, 'text/javascript']]
  )
]);

createServer(async (req, res) => {
  const origin = 'http://' + host + ':' + port;
  if (req.headers.host !== host + ':' + port || (req.headers.origin && req.headers.origin !== origin)) {
    return json(res, 403, { error: 'Local preview only' });
  }
  const url = new URL(req.url, origin);
  const path = url.pathname;
  try {
    if (req.method === 'GET' && files.has(path)) {
      const [file, type] = files.get(path);
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(await readFile(new URL(file, root)));
      return;
    }
    if (path === '/__preview/status' && req.method === 'GET') return json(res, 200, { mode: 'local' });
    if (!path.startsWith('/__preview/')) return json(res, 404, { error: 'Not found' });

    const actor = req.headers['x-preview-account'];
    if (!['1', '2', '3'].includes(actor)) return json(res, 403, { error: 'Select a demo account' });
    if (req.method === 'GET' && path === '/__preview/list') {
      const site = url.searchParams.get('site') || '';
      const before = Number(url.searchParams.get('before'));
      if ((site && !Object.hasOwn(platforms, site)) || !Number.isSafeInteger(before) || before < 0) {
        return json(res, 400, { error: 'Invalid filter' });
      }
      return json(res, 200, list.all(actor, site, site, before, before).map(row => ({ ...row, voted: Boolean(row.voted) })));
    }
    if (req.method === 'POST' && path === '/__preview/add') {
      const { site, code } = await body(req);
      const item = resolveCode(code, site);
      return json(res, 200, add.run(item.site, item.code).changes ? 'added' : 'duplicate');
    }
    if (req.method === 'POST' && path === '/__preview/vote') {
      const { id, voted } = await body(req);
      if (!Number.isSafeInteger(id) || id < 1) return json(res, 400, { error: 'Invalid id' });
      if (voted !== undefined && typeof voted !== 'boolean') return json(res, 400, { error: 'Invalid vote state' });
      const result = setVote(id, actor, voted ?? true);
      return json(res, 200, voted === undefined ? result.status : result);
    }
    return json(res, 404, { error: 'Not found' });
  } catch (error) {
    console.error(error.message);
    if (!res.headersSent) json(res, 400, { error: 'Request failed' });
    else res.end();
  }
}).listen(port, host, () => {
  const url = 'http://' + host + ':' + port + '/';
  console.log('預覽網址：' + url);
  if (process.platform === 'win32' && process.argv.includes('--open')) {
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true });
  }
});
