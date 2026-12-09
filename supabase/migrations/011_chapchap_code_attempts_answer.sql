-- Make the fifth wrong code say so.
--
-- 010 refuses to look at a code while the caller is locked out, and records a
-- failure for every wrong one. That leaves the fifth failure answered "not
-- accepted" and the lockout only on the next attempt, so a student who types
-- five wrong codes — the whole budget — is told nothing about being locked out
-- until they try once more. This migration changes the answer, not the limit:
--
--   * the same five failures in the same fifteen minutes lock the same session
--     out, at the same point, with the same message;
--   * the fifth failure is reported as a lockout in the very answer that
--     records it, so the screen the student is looking at says why they cannot
--     get in;
--   * a locked caller is still refused before the code is examined, so nothing
--     is recorded while locked out and the window still expires instead of
--     sliding forward.
--
-- The rejection had to stay a normal (non-raising) answer for the failure row to
-- survive — PostgREST runs one RPC per transaction, so an exception would roll
-- back the row it just wrote (see 010's header). The return type therefore grows
-- two flags instead of a bare grant: `granted` and `locked`. One row always
-- comes back for a caller who was allowed to try; `granted = true` carries the
-- school and network, `granted = false, locked = true` is the fifth failure.
--
-- `chapchap_enroll` keeps 010's shape: it is not called from the app yet, and
-- account creation passes through the 003 signup trigger and Supabase's own
-- signup rate limits instead. It gets the same treatment when a client uses it.
--
-- Migrations 001-010 are left untouched.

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
    -- The failure above is committed with this answer, so reporting the lockout
    -- here costs nothing: the sixth attempt would raise the same message.
    return query
      select false, public.chapchap_code_locked(), null::uuid, null::uuid,
             null::timestamptz;
    return;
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
  returning * into g;

  return query select true, false, g.school_id, g.network_id, g.expires_at;
end $$;
revoke all on function public.chapchap_guest_redeem(uuid, text) from public;
grant execute on function public.chapchap_guest_redeem(uuid, text) to authenticated;
