import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');

async function setup(t) {
  const database = new PGlite();
  t.after(() => database.close());
  await database.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users (
      id uuid primary key, email_confirmed_at timestamptz, is_anonymous boolean, banned_until timestamptz
    );
    create table auth.identities (user_id uuid, provider text, provider_id text, created_at timestamptz);
    create table auth.sessions (id uuid primary key, user_id uuid, not_after timestamptz);
    create function auth.jwt() returns jsonb language sql stable as
      'select coalesce(nullif(current_setting(''request.jwt.claims'', true), '''')::jsonb, ''{}'')';
    create function auth.uid() returns uuid language sql stable as 'select (auth.jwt()->>''sub'')::uuid';
  `);
  await database.exec(schema);
  return database;
}

async function scalar(database, sql, params = []) {
  const { rows: [row] } = await database.query(sql, params);
  return Object.values(row)[0];
}

async function account(database, { admin = false, confirmed = true, banned = false, expired = false } = {}) {
  const user = randomUUID();
  const session = randomUUID();
  await database.query(
    "insert into auth.users values ($1, case when $2 then now() end, false, case when $3 then now()+interval '1 day' end)",
    [user, confirmed, banned]
  );
  await database.query("insert into auth.sessions values ($1, $2, case when $3 then now()-interval '1 hour' end)",
    [session, user, expired]);
  if (admin) await database.query("insert into ride_private.admin_account(user_id) values ($1)", [user]);
  return { sub: user, session_id: session };
}

async function asRole(database, role, claims = {}) {
  await database.exec('reset role');
  await database.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(claims)]);
  await database.exec('set role ' + role);
}

test('guests can read the board and cannot write or see private records', async t => {
  const database = await setup(t);
  await asRole(database, 'anon');
  assert.equal(await scalar(database, 'select count(*)::integer from public.ride_list(null, null, 10)'), 0);
  await assert.rejects(database.query("select public.ride_add('jmcomic','101','Example')"), /permission denied/);
  await assert.rejects(database.query("select public.ride_vote(1)"), /permission denied/);
  await assert.rejects(database.query('select github_id from ride_private.votes'), /permission denied/);
  await assert.rejects(database.query('select public.ride_reserve_registration()'), /permission denied/);
});

test('writes need a confirmed user and a live session belonging to that user', async t => {
  const database = await setup(t);
  const active = await account(database);
  const other = await account(database);
  const expired = await account(database, { expired: true });
  const banned = await account(database, { banned: true });
  const unconfirmed = await account(database, { confirmed: false });
  for (const claims of [expired, banned, unconfirmed, { sub: active.sub }, { ...active, session_id: other.session_id }]) {
    await asRole(database, 'authenticated', claims);
    await assert.rejects(database.query("select public.ride_add('jmcomic','101','Example')"), /Sign-in required/);
  }

  await asRole(database, 'authenticated', active);
  assert.equal(await scalar(database, "select public.ride_add('jmcomic','101','Example')"), 'added');
  await database.exec('reset role');
  await database.query('delete from auth.sessions where id = $1', [active.session_id]);
  await asRole(database, 'authenticated', active);
  await assert.rejects(database.query("select public.ride_vote(1)"), /Sign-in required/);
});

test('moderation access stops after sign-out, and a relisted work starts with zero votes', async t => {
  const database = await setup(t);
  const moderator = await account(database, { admin: true });
  const member = await account(database);
  await asRole(database, 'authenticated', member);
  assert.equal(await scalar(database, "select public.ride_add('jmcomic','202','Example')"), 'added');
  assert.equal(await scalar(database, "select public.ride_add('jmcomic','202','Duplicate')"), 'duplicate');
  assert.equal(await scalar(database, 'select public.ride_vote(1)'), 'voted');
  await assert.rejects(database.query("select public.ride_remove(1)"), /Administrator required/);

  await asRole(database, 'anon');
  assert.equal(await scalar(database, "select public.ride_jm_title('202')"), 'Example');
  await asRole(database, 'authenticated', moderator);
  assert.equal(await scalar(database, 'select public.ride_remove(1)'), 'removed');
  await asRole(database, 'anon');
  assert.equal(await scalar(database, "select public.ride_jm_title('202')"), null);
  await asRole(database, 'authenticated', member);
  assert.equal(await scalar(database, "select public.ride_add('jmcomic','202','Updated example')"), 'added');
  assert.equal(await scalar(database, 'select votes from public.ride_list(null,null,10)'), 0);
  assert.equal(await scalar(database, 'select public.ride_vote(1)'), 'missing');
  await asRole(database, 'anon');
  assert.equal(await scalar(database, "select public.ride_jm_title('202')"), 'Updated example');

  await database.exec('reset role');
  await database.query('delete from auth.sessions where id = $1', [moderator.session_id]);
  await asRole(database, 'authenticated', moderator);
  await assert.rejects(database.query("select public.ride_remove(2)"), /Administrator required/);
});
