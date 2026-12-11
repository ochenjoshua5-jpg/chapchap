-- Support detailed actor profile views and batch their counters into one
-- RLS-respecting request.
--
-- `app.bsky.actor.getProfile(s)` includes profile banners and counters, but the
-- public REST responses for the underlying tables are subject to row limits.
-- This invoker-rights function aggregates only the profile IDs supplied by the
-- caller and remains subject to the same network RLS policies as direct reads.
alter table public.chapchap_profiles
  add column if not exists banner_path text;

grant update (banner_path)
  on public.chapchap_profiles to authenticated;

create index if not exists chapchap_follows_followed_id_idx
  on public.chapchap_follows (followed_id);
create index if not exists chapchap_posts_author_id_idx
  on public.chapchap_posts (author_id);

create or replace function public.chapchap_profile_counts(p_profile_ids uuid[])
returns table (
  profile_id uuid,
  followers_count bigint,
  follows_count bigint,
  posts_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    target.profile_id,
    (
      select pg_catalog.count(*)
      from public.chapchap_follows as follower
      where follower.followed_id = target.profile_id
    ) as followers_count,
    (
      select pg_catalog.count(*)
      from public.chapchap_follows as followed
      where followed.follower_id = target.profile_id
    ) as follows_count,
    (
      select pg_catalog.count(*)
      from public.chapchap_posts as post
      where post.author_id = target.profile_id
    ) as posts_count
  from pg_catalog.unnest(p_profile_ids) as target(profile_id)
  join public.chapchap_profiles as profile
    on profile.id = target.profile_id;
$$;

revoke all on function public.chapchap_profile_counts(uuid[]) from public;
grant execute on function public.chapchap_profile_counts(uuid[]) to authenticated;
