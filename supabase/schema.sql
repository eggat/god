begin;

create schema if not exists ride_private;
revoke all on schema ride_private from public, anon, authenticated;

create table if not exists ride_private.recommendations (
  id integer generated always as identity primary key,
  site text not null check (site in ('nhentai', 'wnacg', 'jmcomic', 'pixiv')),
  code text not null check (code ~ '^[1-9][0-9]{0,11}$'),
  unique (site, code)
);

create index if not exists ride_recommendations_site_id
  on ride_private.recommendations (site, id desc);

create table if not exists ride_private.votes (
  recommendation_id integer not null references ride_private.recommendations (id) on delete cascade,
  github_id text not null,
  primary key (recommendation_id, github_id)
);

alter table ride_private.recommendations enable row level security;
alter table ride_private.votes enable row level security;
revoke all on all tables in schema ride_private from public, anon, authenticated;

create or replace function ride_private.current_github_id()
returns text
language sql stable
set search_path = ''
as $$
  select provider_id from auth.identities
  where user_id = auth.uid() and provider = 'github'
  order by created_at limit 1
$$;

revoke all on function ride_private.current_github_id() from public, anon, authenticated;

create or replace function public.ride_list(p_site text, p_before integer, p_limit integer)
returns table (id integer, site text, code text, votes integer, voted boolean)
language sql stable security definer
set search_path = ''
as $$
  with viewer as materialized (select ride_private.current_github_id() as github_id),
       page as (
         select r.id, r.site, r.code
         from ride_private.recommendations r
         where (p_site is null or r.site = p_site)
           and (p_before is null or r.id < p_before)
         order by r.id desc
         limit least(greatest(coalesce(p_limit, 25), 1), 100)
       )
  select p.id, p.site, p.code, count(v.github_id)::integer,
         coalesce(bool_or(v.github_id = viewer.github_id), false)
  from page p cross join viewer
  left join ride_private.votes v on v.recommendation_id = p.id
  group by p.id, p.site, p.code
  order by p.id desc
$$;

create or replace function public.ride_add(p_site text, p_code text)
returns text
language plpgsql security definer
set search_path = ''
as $$
begin
  if ride_private.current_github_id() is null then
    raise exception 'GitHub sign-in required' using errcode = '42501';
  end if;

  insert into ride_private.recommendations (site, code) values (p_site, p_code)
  on conflict (site, code) do nothing;
  if found then return 'added'; end if;
  return 'duplicate';
end
$$;

create or replace function public.ride_vote(p_id integer)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  voter text := ride_private.current_github_id();
begin
  if voter is null then
    raise exception 'GitHub sign-in required' using errcode = '42501';
  end if;

  -- Serialize writes for this card, including the threshold check.
  perform 1 from ride_private.recommendations where id = p_id for update;
  if not found then return 'missing'; end if;

  insert into ride_private.votes (recommendation_id, github_id) values (p_id, voter)
  on conflict (recommendation_id, github_id) do nothing;
  if not found then return 'duplicate'; end if;

  if (select count(*) from ride_private.votes where recommendation_id = p_id) >= 3 then
    delete from ride_private.recommendations where id = p_id;
    return 'removed';
  end if;
  return 'voted';
end
$$;

revoke all on function public.ride_list(text, integer, integer) from public, anon, authenticated;
revoke all on function public.ride_add(text, text) from public, anon, authenticated;
revoke all on function public.ride_vote(integer) from public, anon, authenticated;
grant execute on function public.ride_list(text, integer, integer) to anon, authenticated;
grant execute on function public.ride_add(text, text) to authenticated;
grant execute on function public.ride_vote(integer) to authenticated;

notify pgrst, 'reload schema';
commit;
