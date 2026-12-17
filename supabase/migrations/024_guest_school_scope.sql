-- School grants are campus-scoped even when the campus shares a network with
-- other schools. Preserve network-wide access only for legacy/network-only
-- grants whose school_id is NULL.
create or replace function public.chapchap_guest_school()
returns uuid
language sql stable security definer set search_path = '' as $$
  select g.school_id
    from public.chapchap_guest_grants g
   where g.user_id = auth.uid()
     and g.expires_at > now()
$$;
revoke all on function public.chapchap_guest_school() from public;
grant execute on function public.chapchap_guest_school() to authenticated;

create or replace function public.chapchap_guest_can_see_profile(p_profile uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.chapchap_guest_grants g
      join public.chapchap_profiles p on p.id = p_profile
      join public.chapchap_schools s on s.id = p.school_id
     where g.user_id = auth.uid()
       and g.expires_at > now()
       and (
         (g.school_id is not null and p.school_id = g.school_id)
         or (g.school_id is null and g.network_id is not null
             and s.network_id = g.network_id)
       )
  )
$$;
revoke all on function public.chapchap_guest_can_see_profile(uuid) from public;
grant execute on function public.chapchap_guest_can_see_profile(uuid) to authenticated;

-- The member policies are permissive. These restrictive checks prevent an
-- anonymous token that happens to have a profile row from falling through to
-- the member's wider network access. Members are unaffected.
create policy guest_school_scope_profiles
  on public.chapchap_profiles as restrictive
  for select to authenticated
  using (
    not public.chapchap_jwt_is_anonymous()
    or public.chapchap_guest_can_see_profile(id)
  );

create policy guest_school_scope_posts
  on public.chapchap_posts as restrictive
  for select to authenticated
  using (
    not public.chapchap_jwt_is_anonymous()
    or public.chapchap_guest_can_see_profile(author_id)
  );

create policy guest_school_scope_follows
  on public.chapchap_follows as restrictive
  for select to authenticated
  using (
    not public.chapchap_jwt_is_anonymous()
    or (
      public.chapchap_guest_can_see_profile(follower_id)
      and public.chapchap_guest_can_see_profile(followed_id)
    )
  );

create policy guest_school_scope_likes
  on public.chapchap_post_likes as restrictive
  for select to authenticated
  using (
    not public.chapchap_jwt_is_anonymous()
    or exists (
      select 1
        from public.chapchap_posts p
       where p.id = post_id
         and public.chapchap_guest_can_see_profile(p.author_id)
    )
  );

create policy guest_school_scope_reposts
  on public.chapchap_post_reposts as restrictive
  for select to authenticated
  using (
    not public.chapchap_jwt_is_anonymous()
    or exists (
      select 1
        from public.chapchap_posts p
       where p.id = post_id
         and public.chapchap_guest_can_see_profile(p.author_id)
    )
  );
