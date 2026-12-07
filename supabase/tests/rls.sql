-- Run against a disposable database with migrations applied, as an admin.
-- Everything is rolled back, including test auth users and school data.
begin;
insert into public.chapchap_networks (id, name) values
  ('f0000000-0000-4000-8000-000000000001', 'RLS test network A'),
  ('f0000000-0000-4000-8000-000000000002', 'RLS test network B');
insert into public.chapchap_schools (id, network_id, name, handle_suffix, invite_code_hash) values
  ('f1000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001', 'RLS test school A', '.school-a.example', sha256(convert_to('test-only-secret', 'UTF8'))),
  ('f1000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000002', 'RLS test school B', '.school-b.example', sha256(convert_to('test-only-secret-2', 'UTF8')));
insert into auth.users (id) values
  ('f2000000-0000-4000-8000-000000000001'),
  ('f2000000-0000-4000-8000-000000000002'),
  ('f2000000-0000-4000-8000-000000000003');
insert into public.chapchap_profiles (id, school_id, handle, display_name) values
  ('f2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'alice.school-a.example', 'Alice'),
  ('f2000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000001', 'bob.school-a.example', 'Bob'),
  ('f2000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000002', 'eve.school-b.example', 'Eve');
insert into public.chapchap_posts (id, author_id, body) values
  ('f3000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000002', 'Same network'),
  ('f3000000-0000-4000-8000-000000000002', 'f2000000-0000-4000-8000-000000000003', 'Other network');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'f2000000-0000-4000-8000-000000000001', true);

do $$
declare changed integer;
begin
  update public.chapchap_profiles set display_name = 'Changed' where id = 'f2000000-0000-4000-8000-000000000001';
  get diagnostics changed = row_count;
  if changed <> 1 then raise exception 'FAIL: own profile must be editable'; end if;
  update public.chapchap_profiles set display_name = 'Tampered' where id = 'f2000000-0000-4000-8000-000000000002';
  get diagnostics changed = row_count;
  if changed <> 0 then raise exception 'FAIL: another user profile was edited'; end if;
  update public.chapchap_posts set body = 'Tampered' where id = 'f3000000-0000-4000-8000-000000000001';
  get diagnostics changed = row_count;
  if changed <> 0 then raise exception 'FAIL: another user post was edited'; end if;
  raise notice 'PASS: user cannot edit another user profile or post';
end $$;

do $$
begin
  if not exists (select 1 from public.chapchap_posts where id = 'f3000000-0000-4000-8000-000000000001') then
    raise exception 'FAIL: same-network post is not visible';
  end if;
  if exists (select 1 from public.chapchap_posts where id = 'f3000000-0000-4000-8000-000000000002') then
    raise exception 'FAIL: another network post is visible';
  end if;
  raise notice 'PASS: user cannot read another network post';
end $$;


do $$
begin
  begin
    insert into public.chapchap_post_likes (actor_id, post_id)
    values ('f2000000-0000-4000-8000-000000000001', 'f3000000-0000-4000-8000-000000000002');
    raise exception 'FAIL: cross-network like succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.chapchap_follows (follower_id, followed_id)
    values ('f2000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000003');
    raise exception 'FAIL: cross-network follow succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.chapchap_posts (author_id, body, reply_to_id)
    values ('f2000000-0000-4000-8000-000000000001', 'Blocked', 'f3000000-0000-4000-8000-000000000002');
    raise exception 'FAIL: cross-network reply succeeded';
  exception when insufficient_privilege then null;
  end;
  raise notice 'PASS: cross-network like, follow and reply are denied';
end $$;

do $$
begin
  begin
    perform invite_code_hash from public.chapchap_schools where id = 'f1000000-0000-4000-8000-000000000001';
    raise exception 'FAIL: invite_code_hash is readable';
  exception when insufficient_privilege then
    raise notice 'PASS: authenticated user cannot read invite_code_hash';
  end;
end $$;

reset role;
set local role anon;
do $$
begin
  begin
    perform invite_code_hash from public.chapchap_schools where id = 'f1000000-0000-4000-8000-000000000001';
    raise exception 'FAIL: anonymous user can read invite_code_hash';
  exception when insufficient_privilege then
    raise notice 'PASS: anonymous user cannot read invite_code_hash';
  end;
end $$;
rollback;
