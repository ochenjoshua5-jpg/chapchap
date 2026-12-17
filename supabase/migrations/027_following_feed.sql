-- Following is a per-viewer feed, not a school-wide discovery query. Keep the
-- RPC invoker-scoped so table grants and RLS remain the authorization boundary.
create or replace function public.chapchap_following_posts(
  p_limit integer default 50,
  p_cursor_created_at timestamptz default null,
  p_cursor_id uuid default null,
  p_since_created_at timestamptz default null
)
returns setof public.chapchap_posts
language sql
stable
security invoker
set search_path = ''
as $$
  select post.*
    from public.chapchap_posts as post
   where (
     post.author_id = auth.uid()
     or exists (
       select 1
         from public.chapchap_follows as followed
        where followed.follower_id = auth.uid()
          and followed.followed_id = post.author_id
     )
   )
     and (p_since_created_at is null or post.created_at > p_since_created_at)
     and (
       p_cursor_created_at is null
       or (
         p_cursor_id is null
         and post.created_at < p_cursor_created_at
       )
       or (
         p_cursor_id is not null
         and (post.created_at, post.id) < (p_cursor_created_at, p_cursor_id)
       )
     )
   order by post.created_at desc, post.id desc
   limit greatest(1, least(coalesce(p_limit, 50), 100));
$$;
revoke all on function public.chapchap_following_posts(integer, timestamptz, uuid, timestamptz) from public, anon;
grant execute on function public.chapchap_following_posts(integer, timestamptz, uuid, timestamptz) to authenticated;
