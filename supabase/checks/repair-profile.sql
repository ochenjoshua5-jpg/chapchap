-- Repair: give an existing account the profile the signup trigger did not make.
--
-- Why this is a script and not a migration: choosing a school and a handle for
-- a real person is a decision about that person, not a schema change. A
-- migration that guessed would either enroll everyone into one school or fail
-- on a handle collision. Run this once per affected account, with the values
-- spelled out.
--
-- Preconditions:
--   * `supabase/checks/profile-audit.sql` shows the account in section 1 or 4.
--   * You know which school the person belongs to, and their username.
--
-- Run against the project database (SQL editor, or):
--   psql "$SUPABASE_DB_URL" -v email=... -v school=... -v username=... \
--     -f supabase/checks/repair-profile.sql
--
-- The handle is built the same way the trigger builds it: <username><school
-- suffix>, because that suffix is what makes a handle say which school it is
-- from. Safe to re-run: it does nothing when the profile already exists.

begin;

do $$
declare
  v_email text := coalesce(current_setting('chapchap.repair_email', true), '');
  v_school_id text := nullif(current_setting('chapchap.repair_school', true), '');
  v_username text := coalesce(current_setting('chapchap.repair_username', true), '');
  v_user uuid;
  v_school public.chapchap_schools;
  v_handle text;
begin
  if v_email = '' or v_username = '' or v_school_id is null then
    raise exception
      'Set chapchap.repair_email, chapchap.repair_school and chapchap.repair_username first';
  end if;

  select id into v_user from auth.users where lower(email) = lower(v_email);
  if v_user is null then
    raise exception 'No auth.users row for %', v_email;
  end if;

  if exists (select 1 from public.chapchap_profiles where id = v_user) then
    raise notice 'Profile for % already exists; nothing to do', v_email;
    return;
  end if;

  select * into v_school from public.chapchap_schools where id = v_school_id::uuid;
  if v_school.id is null then
    raise exception 'No school with id %', v_school_id;
  end if;

  v_handle := v_username || v_school.handle_suffix;
  if v_username !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?$' then
    raise exception 'Username % is not a valid ChapChap username', v_username;
  end if;
  if exists (select 1 from public.chapchap_profiles where handle = v_handle) then
    raise exception
      'Handle % is already taken; pick a different username for this account', v_handle;
  end if;

  insert into public.chapchap_profiles (id, school_id, handle, display_name)
  values (v_user, v_school.id, v_handle, v_username);

  raise notice 'Enrolled % as %', v_email, v_handle;
end $$;

commit;

-- Example, in the SQL editor:
--   select set_config('chapchap.repair_email', 'student@example.test', false);
--   select set_config('chapchap.repair_school', '<school uuid>', false);
--   select set_config('chapchap.repair_username', 'student', false);
--   -- then run the block above (begin ... commit).
--
-- Verify afterwards with section 4 of profile-audit.sql: the account must show
-- a handle and a profile_school_id. In the app, sign in again: the session reads
-- the profile on start, so the old "not enrolled" screen goes away.
