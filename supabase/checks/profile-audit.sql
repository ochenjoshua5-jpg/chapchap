-- Read-only audit: does every ChapChap account have a profile?
--
-- An account without a row in public.chapchap_profiles can sign in and then
-- sees "Account is not enrolled in a school", because every RLS policy in
-- migration 001 starts from the caller's profile. The usual causes are a
-- signup that happened before migration 003 (which added the after-insert
-- trigger) or a signup whose metadata was not written by the app.
--
-- Run against the project database (SQL editor, or):
--   psql "$SUPABASE_DB_URL" -f supabase/checks/profile-audit.sql
--
-- Nothing here writes.

\pset pager off

-- 1. Accounts the app created (they carry chapchap_signup = 'v1') that have no
--    profile row. This is the list that needs repairing.
select
  u.id,
  u.email,
  u.email_confirmed_at is not null as email_confirmed,
  u.created_at,
  u.raw_user_meta_data ->> 'chapchap_school_id' as school_id,
  u.raw_user_meta_data ->> 'chapchap_username' as username
from auth.users u
left join public.chapchap_profiles p on p.id = u.id
where p.id is null
  and u.raw_user_meta_data ->> 'chapchap_signup' = 'v1'
order by u.created_at desc;

-- 2. How many accounts are stranded, and how many were created by the app at
--    all. A healthy project has 0 in the first column.
select
  count(*) filter (where p.id is null) as without_profile,
  count(*) filter (where p.id is null and u.raw_user_meta_data ->> 'chapchap_signup' = 'v1')
    as without_profile_app_signup,
  count(*) as total_accounts
from auth.users u
left join public.chapchap_profiles p on p.id = u.id;

-- 3. Profiles whose account no longer exists (a deleted user leaves no profile
--    behind, thanks to `on delete cascade`, so this must be 0).
select count(*) as orphaned_profiles
from public.chapchap_profiles p
left join auth.users u on u.id = p.id
where u.id is null;

-- 4. One specific account. Replace the address.
select
  u.id,
  u.email,
  u.email_confirmed_at is not null as email_confirmed,
  u.created_at,
  u.raw_user_meta_data ->> 'chapchap_signup' as signup_version,
  u.raw_user_meta_data ->> 'chapchap_school_id' as school_id,
  u.raw_user_meta_data ->> 'chapchap_username' as username,
  p.handle,
  p.school_id as profile_school_id,
  p.role,
  p.created_at as profile_created_at
from auth.users u
left join public.chapchap_profiles p on p.id = u.id
where lower(u.email) = lower('ochenjosh@gmail.com');
