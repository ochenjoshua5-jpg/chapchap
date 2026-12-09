-- Read-only guest browsing.
-- A guest is a Supabase anonymous session (JWT claim `is_anonymous: true`,
-- role `authenticated`) that redeems a school access code. The grant is
-- read-only and expires after 7 days; nothing about it lets the session write,
-- call chapchap_enroll, or see another network's content.
--
-- Migrations 001-008 are left untouched; this file only adds objects and
-- replaces chapchap_enroll (same signature) so a guest cannot mint a profile.

-- ---------------------------------------------------------------------------
-- 1. Grants: one row per guest session, 7 days from redemption.
-- ---------------------------------------------------------------------------
create table public.chapchap_guest_grants (
  user_id uuid primary key references auth.users(id) on delete cascade,
  school_id uuid references public.chapchap_schools(id) on delete cascade,
  network_id uuid references public.chapchap_networks(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days')
);

alter table public.chapchap_guest_grants enable row level security;
-- No policies and no grants: the table is reachable only through the
-- SECURITY DEFINER functions below, which bypass RLS as the table owner.
revoke all on public.chapchap_guest_grants from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers.
-- `is_anonymous` arrives in the JWT, so it is a request setting, not a table
-- column. Read it defensively: PostgREST exposes `request.jwt.claims` as JSON,
-- while some self-hosted setups also expose `request.jwt.claim.is_anonymous`.
-- ---------------------------------------------------------------------------
create function public.chapchap_jwt_is_anonymous() returns boolean
language plpgsql stable set search_path = '' as $$
declare claims jsonb;
begin
  begin
    claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  exception when others then
    claims := null;
  end;
  if claims is not null and jsonb_typeof(claims -> 'is_anonymous') = 'boolean' then
    return (claims ->> 'is_anonymous')::boolean;
  end if;
  return coalesce(
    nullif(current_setting('request.jwt.claim.is_anonymous', true), ''),
    'false'
  )::boolean;
end $$;
revoke all on function public.chapchap_jwt_is_anonymous() from public;
-- Policies are evaluated as the querying role, so authenticated sessions need
-- EXECUTE. The function only echoes a claim, no data.
grant execute on function public.chapchap_jwt_is_anonymous() to authenticated;

-- Network of the caller's unexpired guest grant, or NULL. SECURITY DEFINER so
-- policy checks on other tables do not recurse back into chapchap_guest_grants
-- (which has RLS on and no policies).
create function public.chapchap_guest_network() returns uuid
language sql stable security definer set search_path = '' as $$
  select g.network_id
  from public.chapchap_guest_grants g
  where g.user_id = auth.uid()
    and g.network_id is not null
    and g.expires_at > now()
$$;
revoke all on function public.chapchap_guest_network() from public;
grant execute on function public.chapchap_guest_network() to authenticated;

-- Whether a guest's grant covers this profile's network. SECURITY DEFINER so
-- the profiles/schools lookups inside the guest policies do not re-enter RLS.
create function public.chapchap_guest_can_see_profile(p_profile uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.chapchap_profiles p
    join public.chapchap_schools s on s.id = p.school_id
    where p.id = p_profile
      and s.network_id = public.chapchap_guest_network()
  )
$$;
revoke all on function public.chapchap_guest_can_see_profile(uuid) from public;
grant execute on function public.chapchap_guest_can_see_profile(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Redeem a school access code for a read-only guest grant.
-- The code check is byte-identical to chapchap_enroll / the signup trigger:
-- sha256(convert_to(code, 'UTF8')) against schools.invite_code_hash.
-- ---------------------------------------------------------------------------
create function public.chapchap_guest_redeem(p_school uuid, p_code text)
returns public.chapchap_guest_grants
language plpgsql security definer set search_path = '' as $$
declare
  s public.chapchap_schools;
  granted public.chapchap_guest_grants;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  -- Only guest sessions redeem. A permanent account has chapchap_enroll; it
  -- must not be able to trade its session for a read-only grant.
  if not public.chapchap_jwt_is_anonymous() then
    raise exception 'Guest access is only available to guest sessions';
  end if;

  select * into s from public.chapchap_schools where id = p_school;
  if s.id is null or s.invite_code_hash is null or p_code is null
     or s.invite_code_hash <> sha256(convert_to(p_code, 'UTF8'))
  then
    raise exception 'Invalid school access code';
  end if;

  -- Re-redeeming (new school, or an extension) replaces the grant in place.
  -- created_at keeps the first redemption; expires_at restarts the 7 days.
  insert into public.chapchap_guest_grants (user_id, school_id, network_id)
  values (auth.uid(), s.id, s.network_id)
  on conflict (user_id) do update
    set school_id = excluded.school_id,
        network_id = excluded.network_id,
        expires_at = now() + interval '7 days'
  returning * into granted;

  return granted;
end $$;
revoke all on function public.chapchap_guest_redeem(uuid, text) from public;
grant execute on function public.chapchap_guest_redeem(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Read-only SELECT policies for guests with a valid grant.
-- These are permissive policies: they OR with the member policies from 001, so
-- an enrolled account is unaffected. Notifications, reports, blobs and
-- preferences get no guest policy at all.
-- ---------------------------------------------------------------------------
create policy guest_read_network_profiles on public.chapchap_profiles
  for select to authenticated
  using (public.chapchap_guest_can_see_profile(id));

create policy guest_read_network_posts on public.chapchap_posts
  for select to authenticated
  using (public.chapchap_guest_can_see_profile(author_id));

create policy guest_read_network_follows on public.chapchap_follows
  for select to authenticated
  using (
    public.chapchap_guest_can_see_profile(follower_id)
    and public.chapchap_guest_can_see_profile(followed_id)
  );

create policy guest_read_network_likes on public.chapchap_post_likes
  for select to authenticated
  using (
    exists (
      select 1 from public.chapchap_posts p
      where p.id = post_id
        and public.chapchap_guest_can_see_profile(p.author_id)
    )
  );

create policy guest_read_network_reposts on public.chapchap_post_reposts
  for select to authenticated
  using (
    exists (
      select 1 from public.chapchap_posts p
      where p.id = post_id
        and public.chapchap_guest_can_see_profile(p.author_id)
    )
  );

-- ---------------------------------------------------------------------------
-- 4. Guests never write. RESTRICTIVE policies AND with every permissive
-- policy, so an anonymous session cannot insert, update or delete even where a
-- permissive policy or a table grant would otherwise allow it.
-- (There is deliberately no restrictive SELECT policy: guests must be able to
-- read their network.)
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'chapchap_networks',
    'chapchap_schools',
    'chapchap_profiles',
    'chapchap_posts',
    'chapchap_follows',
    'chapchap_post_likes',
    'chapchap_post_reposts',
    'chapchap_notifications',
    'chapchap_reports',
    'chapchap_preferences',
    'chapchap_blobs',
    'chapchap_report_moderator_memberships'
  ] loop
    execute format(
      'create policy guest_no_insert on public.%I as restrictive for insert to authenticated
         with check (not public.chapchap_jwt_is_anonymous())', t);
    execute format(
      'create policy guest_no_update on public.%I as restrictive for update to authenticated
         using (not public.chapchap_jwt_is_anonymous())
         with check (not public.chapchap_jwt_is_anonymous())', t);
    execute format(
      'create policy guest_no_delete on public.%I as restrictive for delete to authenticated
         using (not public.chapchap_jwt_is_anonymous())', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 5. chapchap_enroll rejects guest sessions (same body as 001 plus the guard).
-- A guest has the `authenticated` role, so EXECUTE cannot distinguish it; the
-- function body has to. Replaced, not redefined: signature is unchanged.
-- ---------------------------------------------------------------------------
create or replace function public.chapchap_enroll(p_school uuid, p_handle text, p_code text)
returns public.chapchap_profiles
language plpgsql security definer set search_path = '' as $$
declare s public.chapchap_schools; result public.chapchap_profiles;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if public.chapchap_jwt_is_anonymous() then
    raise exception 'Guests cannot enroll; create an account to join';
  end if;
  select * into s from public.chapchap_schools where id = p_school;
  if s.id is null or s.invite_code_hash is null or p_code is null
     or s.invite_code_hash <> sha256(convert_to(p_code, 'UTF8'))
  then raise exception 'Invalid school access code'; end if;
  if p_handle is null
    or right(p_handle, length(s.handle_suffix)) <> s.handle_suffix
    or left(p_handle, length(p_handle) - length(s.handle_suffix)) !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?$' then
    raise exception 'Invalid handle for school';
  end if;
  insert into public.chapchap_profiles (id, school_id, handle)
  values (auth.uid(), s.id, p_handle) returning * into result;
  return result;
end $$;
revoke all on function public.chapchap_enroll(uuid, text, text) from public;
grant execute on function public.chapchap_enroll(uuid, text, text) to authenticated;
