-- Explicit access-code outcomes and stable signup error codes.
--
-- A hash alone cannot tell the client whether a code is wrong, expired, or for
-- another school. Migration 016 defines that contract without guessing: a code
-- is expired only when its matching hash is retained and its explicit expiry
-- timestamp has passed; a code is for another school only when its active hash
-- belongs to a different school. NULL expiry means no scheduled expiry.
--
-- Signup failures use custom SQLSTATEs plus stable message markers so they
-- remain distinguishable through the Auth trigger boundary:
--   CH001 / CHAPCHAP_ACCESS_CODE_WRONG
--   CH002 / CHAPCHAP_ACCESS_CODE_EXPIRED
--   CH003 / CHAPCHAP_ACCESS_CODE_WRONG_SCHOOL
--   CH004 / CHAPCHAP_USERNAME_TAKEN
-- GoTrue's email-collision response remains `user_already_exists`.

alter table public.chapchap_schools
  add column if not exists invite_code_expires_at timestamptz;

alter table public.chapchap_access_config
  add column if not exists universal_code_expires_at timestamptz;

-- ---------------------------------------------------------------------------
-- 1. One internal status check. Active matches at the selected school or the
-- enabled universal code are accepted first. Otherwise an active code owned by
-- a different school is wrong_school; a matching but expired code is expired;
-- everything else is wrong_code. The stored hash is never exposed.
-- ---------------------------------------------------------------------------
create or replace function public.chapchap_access_code_status(
  p_school uuid,
  p_code text
) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  normalised text := public.chapchap_normalize_code(p_code);
  config public.chapchap_access_config;
  code_hash bytea;
begin
  if normalised = '' then
    return 'empty_code';
  end if;

  if not exists (
    select 1 from public.chapchap_schools s where s.id = p_school
  ) then
    return 'no_school';
  end if;

  code_hash := sha256(convert_to(normalised, 'UTF8'));
  select * into config from public.chapchap_access_config where id;

  -- A live school-specific code always works at its own school.
  if exists (
    select 1
    from public.chapchap_schools s
    where s.id = p_school
      and s.invite_code_hash = code_hash
      and (s.invite_code_expires_at is null or s.invite_code_expires_at > now())
  ) then
    return 'accepted';
  end if;

  -- The universal code is accepted only while enabled and not past its
  -- explicitly configured expiry.
  if config.universal_code_enabled
     and config.universal_code_hash = code_hash
     and (config.universal_code_expires_at is null
          or config.universal_code_expires_at > now()) then
    return 'accepted';
  end if;

  -- If the code is live, but only under another school's hash, the student
  -- selected the wrong school. Expired matches do not count as active here.
  if exists (
    select 1
    from public.chapchap_schools other_school
    where other_school.id <> p_school
      and other_school.invite_code_hash = code_hash
      and (other_school.invite_code_expires_at is null
           or other_school.invite_code_expires_at > now())
  ) then
    return 'wrong_school';
  end if;

  -- A known code is expired only when an explicit expiry is in the past. A
  -- revoked/disabled code with no expiry and an unknown code remain wrong_code.
  if exists (
    select 1
    from public.chapchap_schools s
    where s.invite_code_hash = code_hash
      and s.invite_code_expires_at <= now()
  ) or (
    config.universal_code_hash = code_hash
    and config.universal_code_expires_at <= now()
  ) then
    return 'expired_code';
  end if;

  return 'wrong_code';
end $$;
revoke all on function public.chapchap_access_code_status(uuid, text)
  from public, anon, authenticated;

-- Keep existing callers, while making the more informative contract the source
-- of truth for every path.
create or replace function public.chapchap_code_accepted(
  p_school uuid,
  p_code text
) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.chapchap_access_code_status(p_school, p_code) = 'accepted'
$$;
revoke all on function public.chapchap_code_accepted(uuid, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The guest RPC preserves its existing columns and appends `failure_code`.
-- Failures still return normally so the attempt row is committed.
-- ---------------------------------------------------------------------------
drop function if exists public.chapchap_guest_redeem(uuid, text);

create function public.chapchap_guest_redeem(p_school uuid, p_code text)
returns table (
  granted boolean,
  locked boolean,
  school_id uuid,
  network_id uuid,
  expires_at timestamptz,
  failure_code text
)
language plpgsql security definer set search_path = '' as $$
declare
  s public.chapchap_schools;
  g public.chapchap_guest_grants;
  code_status text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if not public.chapchap_jwt_is_anonymous() then
    raise exception 'Guest access is only available to guest sessions';
  end if;
  if public.chapchap_code_locked() then
    raise exception 'Too many attempts. Wait 15 minutes.';
  end if;

  select * into s from public.chapchap_schools where id = p_school;
  code_status := public.chapchap_access_code_status(p_school, p_code);
  if code_status <> 'accepted' then
    perform public.chapchap_code_failed(
      p_school,
      case code_status
        when 'empty_code' then 'empty_code'
        when 'no_school' then 'no_school'
        when 'expired_code' then 'expired_code'
        when 'wrong_school' then 'wrong_school'
        else 'wrong_code'
      end
    );
    return query
      select false,
             public.chapchap_code_locked(),
             null::uuid,
             null::uuid,
             null::timestamptz,
             case when public.chapchap_code_locked()
                  then 'too_many_attempts' else code_status end;
    return;
  end if;

  delete from public.chapchap_code_attempts where user_id = auth.uid();
  insert into public.chapchap_guest_grants (user_id, school_id, network_id)
  values (auth.uid(), s.id, s.network_id)
  on conflict (user_id) do update
    set school_id = excluded.school_id,
        network_id = excluded.network_id,
        expires_at = now() + interval '7 days'
  returning * into g;

  return query
    select true, false, g.school_id, g.network_id, g.expires_at, null::text;
end $$;
revoke all on function public.chapchap_guest_redeem(uuid, text) from public;
grant execute on function public.chapchap_guest_redeem(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Enrollment retains the non-raising failure response (and attempt budget)
-- but records the specific reason for support and consistent server behavior.
-- ---------------------------------------------------------------------------
drop function if exists public.chapchap_enroll(uuid, text, text);

create function public.chapchap_enroll(p_school uuid, p_handle text, p_code text)
returns setof public.chapchap_profiles
language plpgsql security definer set search_path = '' as $$
declare
  s public.chapchap_schools;
  result public.chapchap_profiles;
  code_status text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if public.chapchap_jwt_is_anonymous() then
    raise exception 'Guests cannot enroll; create an account to join';
  end if;
  if public.chapchap_code_locked() then
    raise exception 'Too many attempts. Wait 15 minutes.';
  end if;

  select * into s from public.chapchap_schools where id = p_school;
  code_status := public.chapchap_access_code_status(p_school, p_code);
  if code_status <> 'accepted' then
    perform public.chapchap_code_failed(
      p_school,
      case code_status
        when 'empty_code' then 'empty_code'
        when 'no_school' then 'no_school'
        when 'expired_code' then 'expired_code'
        when 'wrong_school' then 'wrong_school'
        else 'wrong_code'
      end
    );
    return;
  end if;

  if p_handle is null
    or right(p_handle, length(s.handle_suffix)) <> s.handle_suffix
    or left(p_handle, length(p_handle) - length(s.handle_suffix)) !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?$' then
    raise exception 'Invalid handle for school';
  end if;

  delete from public.chapchap_code_attempts where user_id = auth.uid();
  insert into public.chapchap_profiles (id, school_id, handle)
  values (auth.uid(), s.id, p_handle) returning * into result;
  return next result;
end $$;
revoke all on function public.chapchap_enroll(uuid, text, text) from public;
grant execute on function public.chapchap_enroll(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Signup raises a stable, machine-readable code outcome. Wrong school is
-- only returned when a live hash matches a different school; absent, empty,
-- unknown and revoked codes share the ordinary incorrect-code message.
-- ---------------------------------------------------------------------------
create or replace function public.chapchap_validate_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  school public.chapchap_schools;
  username text;
  code text;
  school_id uuid;
  code_status text;
begin
  if new.raw_user_meta_data ->> 'chapchap_signup' is distinct from 'v1' then
    return new;
  end if;
  username := new.raw_user_meta_data ->> 'chapchap_username';
  code := new.raw_user_meta_data ->> 'chapchap_invite_code';
  begin
    school_id := (new.raw_user_meta_data ->> 'chapchap_school_id')::uuid;
  exception when invalid_text_representation then
    school_id := null;
  end;

  code_status := public.chapchap_access_code_status(school_id, code);
  if code_status <> 'accepted' then
    case code_status
      when 'wrong_school' then
        raise exception using
          errcode = 'CH003', message = 'CHAPCHAP_ACCESS_CODE_WRONG_SCHOOL';
      when 'expired_code' then
        raise exception using
          errcode = 'CH002', message = 'CHAPCHAP_ACCESS_CODE_EXPIRED';
      else
        raise exception using
          errcode = 'CH001', message = 'CHAPCHAP_ACCESS_CODE_WRONG';
    end case;
  end if;

  select * into school from public.chapchap_schools where id = school_id;
  if username is null or username !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?$'
     or length(username) > 63 or length(username || school.handle_suffix) > 253 then
    raise exception 'Invalid school handle';
  end if;

  if exists (
    select 1 from public.chapchap_profiles p
    where p.handle = username || school.handle_suffix
  ) then
    raise exception using
      errcode = 'CH004', message = 'CHAPCHAP_USERNAME_TAKEN';
  end if;

  -- Never persist the raw code in auth metadata.
  new.raw_user_meta_data := new.raw_user_meta_data - 'chapchap_invite_code';
  return new;
end $$;
revoke all on function public.chapchap_validate_signup() from public;

-- The profile's unique handle constraint remains the final concurrency guard.
-- Convert its collision to the same stable code as the early availability
-- check; unrelated unique violations are re-raised unchanged.
create or replace function public.chapchap_finish_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  school public.chapchap_schools;
  username text;
  failed_constraint text;
begin
  if new.raw_user_meta_data ->> 'chapchap_signup' is distinct from 'v1' then
    return new;
  end if;
  username := new.raw_user_meta_data ->> 'chapchap_username';
  select * into strict school from public.chapchap_schools
    where id = (new.raw_user_meta_data ->> 'chapchap_school_id')::uuid;

  begin
    insert into public.chapchap_profiles (id, school_id, handle, display_name)
      values (new.id, school.id, username || school.handle_suffix, username);
  exception when unique_violation then
    get stacked diagnostics failed_constraint = constraint_name;
    if failed_constraint = 'chapchap_profiles_handle_key' then
      raise exception using
        errcode = 'CH004', message = 'CHAPCHAP_USERNAME_TAKEN';
    end if;
    raise;
  end;
  return new;
end $$;
revoke all on function public.chapchap_finish_signup() from public;
