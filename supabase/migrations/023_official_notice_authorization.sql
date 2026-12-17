-- Official announcements are written only by school officials. Keep this as
-- restrictive RLS so it composes with (rather than widens) existing policies.
create or replace function public.chapchap_is_official_author(p_author uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
      from public.chapchap_profiles p
     where p.id = p_author
       and p.role in ('teacher', 'admin')
  )
$$;
revoke all on function public.chapchap_is_official_author(uuid) from public;
grant execute on function public.chapchap_is_official_author(uuid) to authenticated;

create policy official_notice_insert
  on public.chapchap_posts as restrictive
  for insert to authenticated
  with check (
    feed_topic <> 'announcements'
    or (author_id = auth.uid() and public.chapchap_is_official_author(author_id))
  );

create policy official_notice_update
  on public.chapchap_posts as restrictive
  for update to authenticated
  using (
    feed_topic <> 'announcements'
    or (author_id = auth.uid() and public.chapchap_is_official_author(author_id))
  )
  with check (
    feed_topic <> 'announcements'
    or (author_id = auth.uid() and public.chapchap_is_official_author(author_id))
  );
