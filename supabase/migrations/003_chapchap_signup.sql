-- Only opt-in ChapChap signups are affected. Other applications sharing
-- Supabase Auth are not enrolled or modified by these triggers.
-- Run on an isolated DEV project first. Invite codes must be high-entropy;
-- protect signup with service-side rate limiting before production use.
create function public.chapchap_validate_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
declare school public.chapchap_schools; username text; code text;
begin
  if new.raw_user_meta_data ->> 'chapchap_signup' is distinct from 'v1' then
    return new;
  end if;
  username := new.raw_user_meta_data ->> 'chapchap_username';
  code := new.raw_user_meta_data ->> 'chapchap_invite_code';
  begin
    select * into school from public.chapchap_schools
      where id = (new.raw_user_meta_data ->> 'chapchap_school_id')::uuid;
  exception when invalid_text_representation then
    raise exception 'Invalid school or access code';
  end;
  if school.id is null or school.invite_code_hash is null or code is null
     or school.invite_code_hash <> sha256(convert_to(code, 'UTF8')) then
    raise exception 'Invalid school or access code';
  end if;
  if username is null or username !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?$'
     or length(username) > 63 or length(username || school.handle_suffix) > 253 then
    raise exception 'Invalid school handle';
  end if;
  -- Never persist the raw code in auth metadata.
  new.raw_user_meta_data := new.raw_user_meta_data - 'chapchap_invite_code';
  return new;
end $$;
revoke all on function public.chapchap_validate_signup() from public;

create function public.chapchap_finish_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
declare school public.chapchap_schools; username text;
begin
  if new.raw_user_meta_data ->> 'chapchap_signup' is distinct from 'v1' then
    return new;
  end if;
  username := new.raw_user_meta_data ->> 'chapchap_username';
  select * into strict school from public.chapchap_schools
    where id = (new.raw_user_meta_data ->> 'chapchap_school_id')::uuid;
  insert into public.chapchap_profiles (id, school_id, handle, display_name)
    values (new.id, school.id, username || school.handle_suffix, username);
  return new;
end $$;
revoke all on function public.chapchap_finish_signup() from public;

create trigger chapchap_validate_signup before insert on auth.users
  for each row execute function public.chapchap_validate_signup();
create trigger chapchap_finish_signup after insert on auth.users
  for each row execute function public.chapchap_finish_signup();
