-- Guess protection for school access codes.
--
-- A code is a short PIN (`123abc`), so the two RPCs that check one — guest
-- redemption and enrollment — are the only place an attacker can try codes in
-- bulk. This migration adds one table of failures plus two helpers, and
-- replaces chapchap_guest_redeem / chapchap_enroll with the same arguments so
-- that each one:
--
--   * refuses to look at the code at all while the caller is locked out,
--     raising 'Too many attempts. Wait 15 minutes.' instead;
--   * records every wrong code, and
--   * forgets the caller's failures as soon as a code is accepted.
--
-- A rejected code is reported as "no rows", not an exception. PostgREST runs
-- one RPC per transaction, so an exception rolls back everything the call wrote
-- — including the failure row it just recorded, which would make the limit
-- impossible to reach. The two functions therefore become set-returning: one
-- row for "accepted", nothing for "not accepted", which keeps the recorded
-- failure. The client turns the empty result into the same student-facing
-- wording it used before. The lockout itself still raises, because by then
-- there is nothing left to record. The upshot for a visitor is five "not
-- accepted" answers, then the lockout message on every attempt until the window
-- passes.
--
-- The lockout is per user, not per school: a session that burns its budget on
-- one network does not get a fresh budget by switching school. The window is a
-- fixed 15 minutes measured from the failures themselves — attempts made while
-- locked out are not recorded, so the lockout always expires instead of sliding
-- forward.
--
-- Migrations 001-009 are left untouched. The signup trigger in 003 also checks
-- a code, but it runs inside Supabase Auth's own signup, after the account
-- exists; that path is covered by Supabase's per-IP anonymous sign-in / signup
-- rate limits instead (see docs/supabase-setup.md), not by this table.

-- ---------------------------------------------------------------------------
-- 1. Failures. RLS on, no policies and no grants: the table is reachable only
-- through the SECURITY DEFINER functions below, which run as the table owner.
-- ---------------------------------------------------------------------------
create table public.chapchap_code_attempts (
  user_id uuid not null references auth.users(id) on delete cascade,
  school_id uuid references public.chapchap_schools(id) on delete cascade,
  failed_at timestamptz not null default now()
);

-- Every read is "this user's recent rows", so that is the index.
create index chapchap_code_attempts_user_window_idx
  on public.chapchap_code_attempts (user_id, failed_at desc);

alter table public.chapchap_code_attempts enable row level security;
revoke all on public.chapchap_code_attempts from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Helpers.
-- Both are SECURITY DEFINER (RLS would otherwise hide the table from them) and
-- are deliberately not granted to any role: only the two RPCs below call them,
-- as the owner. A client must not be able to read, seed or wipe its own rows.
-- ---------------------------------------------------------------------------

-- Whether the caller is locked out: exactly "5 or more failures in the last 15
-- minutes". Read-only on purpose — this is called from the same call that may
-- raise, and a delete here would be rolled back with the exception.
create function public.chapchap_code_locked() returns boolean
language sql stable security definer set search_path = '' as $$
  select count(*) >= 5
  from public.chapchap_code_attempts
  where user_id = auth.uid()
    and failed_at > now() - interval '15 minutes'
$$;
revoke all on function public.chapchap_code_locked() from public, anon, authenticated;

-- Record one wrong code for the caller. Only ever called from a call that
-- returns normally (see the note at the top), so the row survives — which is
-- also why the table is pruned here and nowhere else: the caller's rows that
-- have left the window are dead weight.
create function public.chapchap_code_failed(p_school uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.chapchap_code_attempts
  where user_id = auth.uid()
    and failed_at <= now() - interval '15 minutes';
  insert into public.chapchap_code_attempts (user_id, school_id)
  values (
    auth.uid(),
    -- NULL for a school id that does not exist: still a failure worth counting,
    -- but nothing for the foreign key to point at.
    (select s.id from public.chapchap_schools s where s.id = p_school)
  );
end $$;
revoke all on function public.chapchap_code_failed(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Guest redemption, now guess-protected. Same signature and same body as
-- 009 apart from the lockout, the recording, the NULL rejection and the
-- clearing on success.
-- ---------------------------------------------------------------------------
-- The return type changes from one grant to a set of grants, so a rejection can
-- be "no rows" without rolling back the failure just recorded. Dropped first:
-- `create or replace` cannot change a return type.
drop function if exists public.chapchap_guest_redeem(uuid, text);

create function public.chapchap_guest_redeem(p_school uuid, p_code text)
returns setof public.chapchap_guest_grants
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
  -- Checked before the code, so a locked visitor cannot tell a right code from
  -- a wrong one, and no attempt is recorded while locked out.
  if public.chapchap_code_locked() then
    raise exception 'Too many attempts. Wait 15 minutes.';
  end if;

  select * into s from public.chapchap_schools where id = p_school;
  if s.id is null or s.invite_code_hash is null or p_code is null
     or s.invite_code_hash <> sha256(convert_to(p_code, 'UTF8'))
  then
    perform public.chapchap_code_failed(p_school);
    return;  -- rejected: no rows, and the failure above is kept
  end if;

  -- Accepted: the caller's earlier failures stop counting against them.
  delete from public.chapchap_code_attempts where user_id = auth.uid();

  -- Re-redeeming (new school, or an extension) replaces the grant in place.
  -- created_at keeps the first redemption; expires_at restarts the 7 days.
  insert into public.chapchap_guest_grants (user_id, school_id, network_id)
  values (auth.uid(), s.id, s.network_id)
  on conflict (user_id) do update
    set school_id = excluded.school_id,
        network_id = excluded.network_id,
        expires_at = now() + interval '7 days'
  returning * into granted;

  return next granted;
end $$;
revoke all on function public.chapchap_guest_redeem(uuid, text) from public;
grant execute on function public.chapchap_guest_redeem(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Enrollment, now guess-protected. Same signature and same body as 009
-- apart from the same additions.
-- ---------------------------------------------------------------------------
-- Same shape change as the redeem function above.
drop function if exists public.chapchap_enroll(uuid, text, text);

create function public.chapchap_enroll(p_school uuid, p_handle text, p_code text)
returns setof public.chapchap_profiles
language plpgsql security definer set search_path = '' as $$
declare s public.chapchap_schools; result public.chapchap_profiles;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if public.chapchap_jwt_is_anonymous() then
    raise exception 'Guests cannot enroll; create an account to join';
  end if;
  if public.chapchap_code_locked() then
    raise exception 'Too many attempts. Wait 15 minutes.';
  end if;
  select * into s from public.chapchap_schools where id = p_school;
  if s.id is null or s.invite_code_hash is null or p_code is null
     or s.invite_code_hash <> sha256(convert_to(p_code, 'UTF8'))
  then
    perform public.chapchap_code_failed(p_school);
    return;  -- rejected: no rows, and the failure above is kept
  end if;
  -- A bad handle is not a guess: it is neither recorded nor blocked by the
  -- lockout, so it still raises after a wrong code has been counted.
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
