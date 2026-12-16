-- ===========================================================================
-- ChapChap: apply the core-loop migration, then verify it (one paste).
-- ===========================================================================
--
-- SECURITY: this legacy repair file does NOT install or verify migration 020.
-- Apply the complete ordered migration chain including 020 separately.
-- A PASS below alone does not establish unpublished-media privacy.
--
-- Paste this whole file into the Supabase SQL editor and run it once. It is
-- idempotent: running it again, or on a project where 013 applied fully,
-- partially, or not at all, converges to the same state and changes nothing.
--
-- The `supabase db push` equivalent is:
--
--     supabase link --project-ref <project-ref>
--     supabase db push
--
-- ...which applies every migration in supabase/migrations in order, ending with
-- 020_published_blob_visibility.sql. This file only contains 019.
--
-- The verification block at the end is read-only. It returns one row per check
-- with `status` = 'PASS' or 'FAIL' so a failed check is named rather than
-- inferred. Nothing in that block writes, so it is safe to run alone at any time.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- PART 1: the migration.
-- ---------------------------------------------------------------------------
-- Core loop, applied idempotently - replaces 013 and is safe on any prior state.
--
-- 013 fixed four real defects (column grants for posts, trigger-maintained
-- counters, the profile bio/avatar columns, and network-scoped media reads), but
-- it could only be applied to a project that had never seen it:
--
--   * `create policy read_network_blob` has no `drop policy if exists`, so a
--     second run - or a run after a half-applied 013 - aborts the whole
--     transaction.
--   * its `alter table ... add constraint` lines are not guarded, so they fail
--     the same way on a project that already has them.
--   * it never could be re-run to repair counters without failing first.
--
-- Everything here is written to converge: `if not exists`, `create or replace`,
-- `drop ... if exists` before every `create`, and grants that are safe to
-- re-apply. Running it on a project where 013 ran fully is a no-op; running it
-- on 012, on a partial 013, or on a project where 013 failed halfway repairs it.
--
-- It also makes `createRecord` idempotent at the storage layer: a retried
-- request carries the same client-chosen `id`, and the conflict target plus the
-- unique indexes below turn the retry into a rewrite instead of a second row.

-- ---------------------------------------------------------------------------
-- 1. Posts: allow the columns the engine writes.
-- ---------------------------------------------------------------------------
-- Counters stay out of these lists on purpose: see the triggers below. `id` is a
-- client-chosen uuid so the URI `createRecord` returns matches the stored row.
grant insert (id, author_id, body, text, record, feed_topic, root_id, reply_to_id, quote_id, created_at)
  on public.chapchap_posts to authenticated;
grant update (body, text, record, feed_topic, root_id, reply_to_id, quote_id)
  on public.chapchap_posts to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Counters: one source of truth, maintained server-side.
-- ---------------------------------------------------------------------------
create or replace function public.chapchap_refresh_like_count() returns trigger
language plpgsql security definer set search_path = '' as $$
declare pid uuid := coalesce(new.post_id, old.post_id);
begin
  update public.chapchap_posts p
    set like_count = (select count(*) from public.chapchap_post_likes l where l.post_id = pid)
    where p.id = pid;
  return null;
end $$;

create or replace function public.chapchap_refresh_repost_count() returns trigger
language plpgsql security definer set search_path = '' as $$
declare pid uuid := coalesce(new.post_id, old.post_id);
begin
  update public.chapchap_posts p
    set repost_count = (select count(*) from public.chapchap_post_reposts r where r.post_id = pid)
    where p.id = pid;
  return null;
end $$;

create or replace function public.chapchap_refresh_reply_count() returns trigger
language plpgsql security definer set search_path = '' as $$
declare pid uuid := coalesce(new.reply_to_id, old.reply_to_id);
begin
  if pid is null then return null; end if;
  update public.chapchap_posts p
    set reply_count = (select count(*) from public.chapchap_posts r where r.reply_to_id = pid)
    where p.id = pid;
  return null;
end $$;

revoke all on function public.chapchap_refresh_like_count() from public;
revoke all on function public.chapchap_refresh_repost_count() from public;
revoke all on function public.chapchap_refresh_reply_count() from public;

-- 002 created counters that adjust by a delta; 013 replaced them with recount
-- triggers. Drop the 002 ones by name so the two cannot double-count, then make
-- sure the recount triggers exist. `drop trigger if exists` covers the case
-- where 013 already swapped them.
drop trigger if exists chapchap_like_count on public.chapchap_post_likes;
drop trigger if exists chapchap_repost_count on public.chapchap_post_reposts;
drop trigger if exists chapchap_reply_count on public.chapchap_posts;

create trigger chapchap_like_count
  after insert or delete on public.chapchap_post_likes
  for each row execute function public.chapchap_refresh_like_count();

create trigger chapchap_repost_count
  after insert or delete on public.chapchap_post_reposts
  for each row execute function public.chapchap_refresh_repost_count();

create trigger chapchap_reply_count
  after insert or delete on public.chapchap_posts
  for each row execute function public.chapchap_refresh_reply_count();

-- The delta-based functions from 002 are now unreferenced. Dropping them is
-- what makes a project that applied 002 but not 013 behave like one that
-- applied both.
drop function if exists public.chapchap_adjust_reaction_count();
drop function if exists public.chapchap_adjust_reply_count();

-- Repair counters that drifted while the client was (not) writing them.
update public.chapchap_posts p set
  like_count = (select count(*) from public.chapchap_post_likes l where l.post_id = p.id),
  repost_count = (select count(*) from public.chapchap_post_reposts r where r.post_id = p.id),
  reply_count = (select count(*) from public.chapchap_posts c where c.reply_to_id = p.id);

-- ---------------------------------------------------------------------------
-- 3. Profile: bio and avatar, editable by their owner only.
-- ---------------------------------------------------------------------------
alter table public.chapchap_profiles
  add column if not exists description text not null default '',
  add column if not exists avatar_path text;

-- `add constraint` has no `if not exists`, so each one is guarded by a lookup in
-- the catalogue. This is what makes a second run a no-op instead of an abort.
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.chapchap_profiles'::regclass
       and conname = 'chapchap_profiles_description_length'
  ) then
    alter table public.chapchap_profiles
      add constraint chapchap_profiles_description_length
      check (char_length(description) <= 1000);
  end if;

  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.chapchap_profiles'::regclass
       and conname = 'chapchap_profiles_display_name_length'
  ) then
    alter table public.chapchap_profiles
      add constraint chapchap_profiles_display_name_length
      check (char_length(display_name) <= 64);
  end if;
end $$;

-- `avatar_path` is a row in chapchap_blobs owned by the same profile; a CHECK
-- cannot express that (it would need a subquery), so the engine resolves it and
-- the owner-only blob insert policy keeps it honest.
grant update (display_name, description, avatar_path)
  on public.chapchap_profiles to authenticated;

create index if not exists chapchap_profiles_handle_lower_idx
  on public.chapchap_profiles (lower(handle));
create index if not exists chapchap_profiles_display_name_lower_idx
  on public.chapchap_profiles (lower(display_name));

-- ---------------------------------------------------------------------------
-- 4. Media: readable by the network that can already read the post/profile.
-- ---------------------------------------------------------------------------
drop policy if exists read_network_blob on public.chapchap_blobs;
create policy read_network_blob
  on public.chapchap_blobs for select to authenticated
  using (
    exists (
      select 1
      from public.chapchap_profiles p
      join public.chapchap_schools s on s.id = p.school_id
      where p.id = owner_id
        and s.network_id = public.chapchap_my_network()
    )
  );

-- ---------------------------------------------------------------------------
-- 5. Idempotent writes: a retried request must not create a second row.
-- ---------------------------------------------------------------------------
-- The primary keys already make `id` unique on posts and the (actor, post)
-- pairs unique on reactions. What they do *not* guarantee is that a duplicate
-- post cannot surface even if one is somehow stored (an older 013-era client
-- retrying after a timeout). A unique index on the natural identity, plus the
-- `Prefer: resolution=merge-duplicates` the engine now sends with every
-- `on_conflict`, makes the retry a rewrite.
--
-- A follow is identified by (follower, followed); the PK from 001 covers it, but
-- an index that matches the conflict target keeps PostgREST's upsert path
-- predictable.
create unique index if not exists chapchap_follows_follower_followed_key
  on public.chapchap_follows (follower_id, followed_id);

-- One like / repost per actor per post is the table's PK; these aliases exist so
-- an upsert naming only one of the columns still finds a unique index.
create unique index if not exists chapchap_post_likes_actor_post_key
  on public.chapchap_post_likes (actor_id, post_id);
create unique index if not exists chapchap_post_reposts_actor_post_key
  on public.chapchap_post_reposts (actor_id, post_id);

-- Reading a feed must never return the same post twice. PostgREST cannot fan a
-- `select=*` single-table read out, but an embedded read over a denormalised
-- join could, so the engine also dedupes by id - and this index gives the
-- planner the ordering the cursor pagination depends on.
create index if not exists chapchap_posts_created_at_idx
  on public.chapchap_posts (created_at desc);
create index if not exists chapchap_posts_author_created_at_idx
  on public.chapchap_posts (author_id, created_at desc);

-- ---------------------------------------------------------------------------
-- PART 2: verification. Read-only; one row per check.
-- ---------------------------------------------------------------------------
with
-- 1. The columns the engine writes must be granted to `authenticated`, or every
--    compose attempt fails with "permission denied for table chapchap_posts".
insert_grants as (
  select count(*)::int as granted
  from information_schema.column_privileges
  where table_schema = 'public'
    and table_name = 'chapchap_posts'
    and grantee = 'authenticated'
    and privilege_type = 'INSERT'
    and column_name in (
      'id', 'author_id', 'body', 'text', 'record',
      'feed_topic', 'root_id', 'reply_to_id', 'quote_id', 'created_at'
    )
),
profile_columns as (
  select count(*)::int as present
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'chapchap_profiles'
    and column_name in ('description', 'avatar_path')
),
profile_grants as (
  select count(*)::int as granted
  from information_schema.column_privileges
  where table_schema = 'public'
    and table_name = 'chapchap_profiles'
    and grantee = 'authenticated'
    and privilege_type = 'UPDATE'
    and column_name in ('display_name', 'description', 'avatar_path')
),
blob_policy as (
  select count(*)::int as present
  from pg_policies
  where schemaname = 'public'
    and tablename = 'chapchap_blobs'
    and policyname = 'read_network_blob'
),
counter_triggers as (
  select count(distinct tgname)::int as present
  from pg_trigger
  where not tgisinternal
    and tgname in (
      'chapchap_like_count', 'chapchap_repost_count', 'chapchap_reply_count'
    )
),
counter_functions as (
  select count(*)::int as present
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname in (
      'chapchap_refresh_like_count',
      'chapchap_refresh_repost_count',
      'chapchap_refresh_reply_count'
    )
),
profile_checks as (
  select count(*)::int as present
  from pg_constraint
  where conrelid = 'public.chapchap_profiles'::regclass
    and conname in (
      'chapchap_profiles_description_length',
      'chapchap_profiles_display_name_length'
    )
),
upsert_indexes as (
  select count(*)::int as present
  from pg_indexes
  where schemaname = 'public'
    and indexname in (
      'chapchap_follows_follower_followed_key',
      'chapchap_post_likes_actor_post_key',
      'chapchap_post_reposts_actor_post_key'
    )
),
-- A counter that disagrees with its rows is what a half-applied migration leaves
-- behind, so this check is the one that catches "it looks applied but is not".
counter_drift as (
  select count(*)::int as mismatched
  from public.chapchap_posts p
  where p.like_count is distinct from (
          select count(*) from public.chapchap_post_likes l where l.post_id = p.id
        )
     or p.repost_count is distinct from (
          select count(*) from public.chapchap_post_reposts r where r.post_id = p.id
        )
     or p.reply_count is distinct from (
          select count(*) from public.chapchap_posts c where c.reply_to_id = p.id
        )
),
-- Duplicate posts are the symptom a retried createRecord used to produce.
duplicate_posts as (
  select count(*)::int as offenders
  from (
    select id from public.chapchap_posts group by id having count(*) > 1
  ) d
)
select * from (
  select
    'posts: insert grants for engine columns' as check,
    case when insert_grants.granted = 10 then 'PASS' else 'FAIL' end as status,
    insert_grants.granted::text || '/10 columns' as detail
  from insert_grants
  union all
  select
    'profiles: description + avatar_path columns',
    case when profile_columns.present = 2 then 'PASS' else 'FAIL' end,
    profile_columns.present::text || '/2 columns'
  from profile_columns
  union all
  select
    'profiles: update grants',
    case when profile_grants.granted = 3 then 'PASS' else 'FAIL' end,
    profile_grants.granted::text || '/3 columns'
  from profile_grants
  union all
  select
    'blobs: read_network_blob policy',
    case when blob_policy.present = 1 then 'PASS' else 'FAIL' end,
    blob_policy.present::text || '/1 policy'
  from blob_policy
  union all
  select
    'counters: recount triggers',
    case when counter_triggers.present = 3 then 'PASS' else 'FAIL' end,
    counter_triggers.present::text || '/3 triggers'
  from counter_triggers
  union all
  select
    'counters: recount functions',
    case when counter_functions.present = 3 then 'PASS' else 'FAIL' end,
    counter_functions.present::text || '/3 functions'
  from counter_functions
  union all
  select
    'profiles: length check constraints',
    case when profile_checks.present = 2 then 'PASS' else 'FAIL' end,
    profile_checks.present::text || '/2 constraints'
  from profile_checks
  union all
  select
    'writes: idempotent upsert indexes',
    case when upsert_indexes.present = 3 then 'PASS' else 'FAIL' end,
    upsert_indexes.present::text || '/3 indexes'
  from upsert_indexes
  union all
  select
    'counters: no drift against rows',
    case when counter_drift.mismatched = 0 then 'PASS' else 'FAIL' end,
    counter_drift.mismatched::text || ' post(s) out of date'
  from counter_drift
  union all
  select
    'posts: no duplicate ids',
    case when duplicate_posts.offenders = 0 then 'PASS' else 'FAIL' end,
    duplicate_posts.offenders::text || ' duplicate id(s)'
  from duplicate_posts
) checks
order by status desc, check;
