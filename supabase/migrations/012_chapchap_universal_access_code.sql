-- One universal access code for every school, in one place.
--
-- A school code is stored per row (`chapchap_schools.invite_code_hash`) and
-- every RPC compared against exactly that row, so a visitor needed a different
-- code per school and could not get in anywhere before an administrator
-- provisioned one. This migration adds a single central switch:
--
--   * `chapchap_access_config` holds at most one row: the hash of the universal
--     code and whether it is enabled. Changing the code later is one statement
--     (see docs/supabase-setup.md), not one per school.
--   * `chapchap_code_accepted(school, code)` is the only place a code is
--     checked. It trims and case-folds the input first, so `123ABC` and
--     `" 123abc "` are the same code as `123abc`, then accepts the universal
--     code for any existing school, and falls back to that school's own hash.
--   * `chapchap_guest_redeem` and `chapchap_enroll` keep the shapes they had in
--     011 and 010 — same arguments, same answers — and now record *why* a code
--     was refused (`reason` on `chapchap_code_attempts`) instead of only that it
--     was.
--
-- Migrations 001-011 are left untouched.

-- ---------------------------------------------------------------------------
-- 1. The central code. RLS on, no policies, no grants: reachable only through
-- the SECURITY DEFINER helpers below. The hash is never exposed to the client.
-- ---------------------------------------------------------------------------
create table public.chapchap_access_config (
  id boolean primary key default true check (id),
  universal_code_hash bytea,
  universal_code_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.chapchap_access_config enable row level security;
revoke all on public.chapchap_access_config from public, anon, authenticated;

-- The universal code is `123abc`. Stored the same way as a school code:
-- sha256 over the normalised bytes, never the code itself.
insert into public.chapchap_access_config (id, universal_code_hash)
values (true, sha256(convert_to('123abc', 'UTF8')));

-- ---------------------------------------------------------------------------
-- 2. One normalisation rule, server-side. The app trims and lowercases before
-- it sends a code (src/lib/accessCode.ts); this is the same rule applied again
-- so a code pasted straight into the API, or sent by an older build, still
-- matches. Both layer must agree, so this is deliberately the only SQL that
-- trims or lowercases anything.
-- ---------------------------------------------------------------------------
create function public.chapchap_normalize_code(p_code text) returns text
language sql immutable as $$
  -- `btrim` alone only removes spaces; a code pasted from a phone often carries
  -- a tab or a newline, and the app's `trim()` removes those too.
  select lower(regexp_replace(coalesce(p_code, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'))
$$;
revoke all on function public.chapchap_normalize_code(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The single code check. TRUE when the code is the enabled universal code
-- and the school exists, or when it matches that school's own hash.
-- ---------------------------------------------------------------------------
create function public.chapchap_code_accepted(p_school uuid, p_code text)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.chapchap_access_config;
  normalised text := public.chapchap_normalize_code(p_code);
begin
  if normalised = '' then
    return false;
  end if;
  if not exists (select 1 from public.chapchap_schools s where s.id = p_school) then
    return false;
  end if;

  select * into c from public.chapchap_access_config where id;
  if c.universal_code_enabled
     and c.universal_code_hash is not null
     and c.universal_code_hash = sha256(convert_to(normalised, 'UTF8')) then
    return true;
  end if;

  return exists (
    select 1
    from public.chapchap_schools s
    where s.id = p_school
      and s.invite_code_hash is not null
      and s.invite_code_hash = sha256(convert_to(normalised, 'UTF8'))
  );
end $$;
revoke all on function public.chapchap_code_accepted(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Every failure says why. `reason` is a short machine-readable label
-- ('no_school', 'empty_code', 'wrong_code'), so a rejected attempt can be
-- diagnosed without logging the code that was typed.
-- ---------------------------------------------------------------------------
alter table public.chapchap_code_attempts
  add column if not exists reason text;

create or replace function public.chapchap_code_failed(
  p_school uuid,
  p_reason text default 'wrong_code'
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.chapchap_code_attempts
  where user_id = auth.uid()
    and failed_at <= now() - interval '15 minutes';
  insert into public.chapchap_code_attempts (user_id, school_id, reason)
  values (
    auth.uid(),
    (select s.id from public.chapchap_schools s where s.id = p_school),
    p_reason
  );
end $$;
revoke all on function public.chapchap_code_failed(uuid, text) from public, anon, authenticated;
revoke all on function public.chapchap_code_failed(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Guest redemption: 011's shape, one shared check, a reason per failure.
-- ---------------------------------------------------------------------------
drop function if exists public.chapchap_guest_redeem(uuid, text);

create function public.chapchap_guest_redeem(p_school uuid, p_code text)
returns table (
  granted boolean,
  locked boolean,
  school_id uuid,
  network_id uuid,
  expires_at timestamptz
)
language plpgsql security definer set search_path = '' as $$
declare
  s public.chapchap_schools;
  g public.chapchap_guest_grants;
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

  if not public.chapchap_code_accepted(p_school, p_code) then
    perform public.chapchap_code_failed(
      p_school,
      case
        when s.id is null then 'no_school'
        when public.chapchap_normalize_code(p_code) = '' then 'empty_code'
        else 'wrong_code'
      end
    );
    -- Reporting the lockout in the answer that triggers it is free: the
    -- failure row above is committed with it, so the next attempt answers
    -- the same thing.
    return query
      select false, public.chapchap_code_locked(), null::uuid, null::uuid,
             null::timestamptz;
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

  return query select true, false, g.school_id, g.network_id, g.expires_at;
end $$;
revoke all on function public.chapchap_guest_redeem(uuid, text) from public;
grant execute on function public.chapchap_guest_redeem(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Enrollment: 010's shape, same shared check, same reasons. The universal
-- code enrolls at the school the visitor picked, so the handle still has to
-- carry that school's suffix.
-- ---------------------------------------------------------------------------
drop function if exists public.chapchap_enroll(uuid, text, text);

create function public.chapchap_enroll(p_school uuid, p_handle text, p_code text)
returns setof public.chapchap_profiles
language plpgsql security definer set search_path = '' as $$
declare
  s public.chapchap_schools;
  result public.chapchap_profiles;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if public.chapchap_jwt_is_anonymous() then
    raise exception 'Guests cannot enroll; create an account to join';
  end if;
  if public.chapchap_code_locked() then
    raise exception 'Too many attempts. Wait 15 minutes.';
  end if;

  select * into s from public.chapchap_schools where id = p_school;

  if not public.chapchap_code_accepted(p_school, p_code) then
    perform public.chapchap_code_failed(
      p_school,
      case
        when s.id is null then 'no_school'
        when public.chapchap_normalize_code(p_code) = '' then 'empty_code'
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
-- 7. Signup. Account creation validates the code in a BEFORE INSERT trigger on
-- auth.users (003), not through chapchap_enroll, so it needs the same shared
-- check — otherwise the universal code would browse but not enroll.
-- ---------------------------------------------------------------------------
create or replace function public.chapchap_validate_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  school public.chapchap_schools;
  username text;
  code text;
  school_id uuid;
begin
  if new.raw_user_meta_data ->> 'chapchap_signup' is distinct from 'v1' then
    return new;
  end if;
  username := new.raw_user_meta_data ->> 'chapchap_username';
  code := new.raw_user_meta_data ->> 'chapchap_invite_code';
  begin
    school_id := (new.raw_user_meta_data ->> 'chapchap_school_id')::uuid;
  exception when invalid_text_representation then
    raise exception 'Invalid school or access code';
  end;

  if not public.chapchap_code_accepted(school_id, code) then
    raise exception 'Invalid school or access code';
  end if;

  select * into school from public.chapchap_schools where id = school_id;
  if username is null or username !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?$'
     or length(username) > 63 or length(username || school.handle_suffix) > 253 then
    raise exception 'Invalid school handle';
  end if;

  -- Never persist the raw code in auth metadata.
  new.raw_user_meta_data := new.raw_user_meta_data - 'chapchap_invite_code';
  return new;
end $$;
revoke all on function public.chapchap_validate_signup() from public;
