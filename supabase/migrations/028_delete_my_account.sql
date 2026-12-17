-- Self-service account deletion. Profile-owned tables use ON DELETE CASCADE;
-- reports have a nullable subject FK, and review rows have a restrictive
-- reviewer FK, so remove the caller's reviewer rows explicitly before the
-- profile. This function never accepts a caller-supplied user id.
create or replace function public.chapchap_delete_my_account()
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
begin
  if caller_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'Guest accounts cannot be deleted' using errcode = '42501';
  end if;

  delete from public.chapchap_report_reviews
   where reviewer_id = caller_id;
  delete from public.chapchap_profiles
   where id = caller_id;
  delete from auth.users
   where id = caller_id;

  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.chapchap_delete_my_account() from public, anon;
grant execute on function public.chapchap_delete_my_account() to authenticated;
