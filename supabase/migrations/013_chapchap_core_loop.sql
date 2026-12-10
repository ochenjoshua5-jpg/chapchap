-- Core social loop: posting, reactions, profile editing and media reads.
--
-- Four defects made the loop impossible on a real project, all of them
-- permission or schema gaps rather than app bugs (see docs/engine-coverage.md):
--
--   1. `insert into chapchap_posts` was denied for `authenticated`: 001 grants
--      insert on (author_id, body, feed_topic, root_id, reply_to_id, quote_id)
--      but the engine also writes `id`, `text`, `record` and `created_at`. Every
--      compose attempt failed with "permission denied for table chapchap_posts".
--   2. Like/repost/reply counters were written by the client, and the column
--      grants never allowed it, so counts stayed at 0 (or the write failed
--      outright). They are now maintained by triggers and are not client
--      writable at all.
--   3. `chapchap_profiles` had no `description` or `avatar_path`, so "edit my
--      profile" could only change the display name.
--   4. `read_own_blob` (008) is owner-only, so an image was visible to the
--      account that uploaded it and to nobody else - every avatar and every
--      image post rendered blank for the rest of the school. Media is network
--      content exactly like the post that embeds it, so network members may
--      read it; a different network still may not.
--
-- Nothing here rewrites 001-012; it replaces grants and adds triggers.

-- ---------------------------------------------------------------------------
-- 1. Posts: allow the columns the engine writes.
-- ---------------------------------------------------------------------------
-- Counters are deliberately absent: see the triggers below. `id` is a
-- client-chosen uuid so the URI handed back by `createRecord` matches the row.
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

drop trigger if exists chapchap_like_count on public.chapchap_post_likes;
create trigger chapchap_like_count
  after insert or delete on public.chapchap_post_likes
  for each row execute function public.chapchap_refresh_like_count();

drop trigger if exists chapchap_repost_count on public.chapchap_post_reposts;
create trigger chapchap_repost_count
  after insert or delete on public.chapchap_post_reposts
  for each row execute function public.chapchap_refresh_repost_count();

drop trigger if exists chapchap_reply_count on public.chapchap_posts;
create trigger chapchap_reply_count
  after insert or delete on public.chapchap_posts
  for each row execute function public.chapchap_refresh_reply_count();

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

alter table public.chapchap_profiles
  add constraint chapchap_profiles_description_length check (char_length(description) <= 1000),
  add constraint chapchap_profiles_display_name_length check (char_length(display_name) <= 64);

-- `avatar_path` is a row in chapchap_blobs owned by the same profile; the check
-- cannot live in a CHECK constraint (it would need a subquery), so 013 relies on
-- the engine to resolve it and on the owner-only insert policy for blobs.
grant update (display_name, description, avatar_path)
  on public.chapchap_profiles to authenticated;

-- Case-insensitive lookups for school-wide people search.
create index if not exists chapchap_profiles_handle_lower_idx
  on public.chapchap_profiles (lower(handle));
create index if not exists chapchap_profiles_display_name_lower_idx
  on public.chapchap_profiles (lower(display_name));

-- ---------------------------------------------------------------------------
-- 4. Media: readable by the network that can already read the post/profile.
-- ---------------------------------------------------------------------------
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
