-- ChapChap tables are prefixed to avoid changing existing public application tables.
-- School access codes must be provisioned by a trusted administrator, never in the app.
create table public.chapchap_networks (
  id uuid primary key default gen_random_uuid(),
  name text not null unique
);

create table public.chapchap_schools (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  network_id uuid not null references public.chapchap_networks(id),
  handle_suffix text not null unique,
  invite_code_hash bytea,
  created_at timestamptz not null default now()
);

create table public.chapchap_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  school_id uuid not null references public.chapchap_schools(id),
  handle text not null unique,
  display_name text not null default '',
  role text not null default 'student' check (role in ('student','teacher','prefect','admin')),
  verified boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.chapchap_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.chapchap_profiles(id) on delete cascade,
  body text not null check (char_length(body) <= 3000),
  feed_topic text not null default 'general',
  root_id uuid references public.chapchap_posts(id) on delete cascade,
  reply_to_id uuid references public.chapchap_posts(id) on delete cascade,
  quote_id uuid references public.chapchap_posts(id) on delete set null,
  like_count integer not null default 0 check (like_count >= 0),
  repost_count integer not null default 0 check (repost_count >= 0),
  reply_count integer not null default 0 check (reply_count >= 0),
  created_at timestamptz not null default now()
);

create table public.chapchap_follows (
  follower_id uuid not null references public.chapchap_profiles(id) on delete cascade,
  followed_id uuid not null references public.chapchap_profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followed_id), check (follower_id <> followed_id)
);
create table public.chapchap_post_likes (
  actor_id uuid not null references public.chapchap_profiles(id) on delete cascade,
  post_id uuid not null references public.chapchap_posts(id) on delete cascade,
  created_at timestamptz not null default now(), primary key (actor_id, post_id)
);
create table public.chapchap_post_reposts (
  actor_id uuid not null references public.chapchap_profiles(id) on delete cascade,
  post_id uuid not null references public.chapchap_posts(id) on delete cascade,
  created_at timestamptz not null default now(), primary key (actor_id, post_id)
);
create table public.chapchap_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.chapchap_profiles(id) on delete cascade,
  actor_id uuid references public.chapchap_profiles(id) on delete cascade,
  post_id uuid references public.chapchap_posts(id) on delete cascade,
  kind text not null, read_at timestamptz, created_at timestamptz not null default now()
);
create table public.chapchap_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.chapchap_profiles(id) on delete cascade,
  post_id uuid references public.chapchap_posts(id) on delete set null,
  subject_id uuid references public.chapchap_profiles(id) on delete set null,
  reason text not null, created_at timestamptz not null default now(),
  check (post_id is not null or subject_id is not null)
);

-- Resolve network membership without recursive profile policies. Users without
-- an enrolled profile get NULL and cannot read network content.
create function public.chapchap_my_network() returns uuid
language sql stable security definer set search_path = ''
as $$ select s.network_id from public.chapchap_profiles p
  join public.chapchap_schools s on s.id = p.school_id where p.id = auth.uid() $$;
revoke all on function public.chapchap_my_network() from public;
grant execute on function public.chapchap_my_network() to authenticated;

-- Avoid recursive post RLS when validating reply/quote references.
create function public.chapchap_can_reference_post(p_post uuid) returns boolean
language sql stable security definer set search_path = ''
as $$ select p_post is null or exists (
  select 1 from public.chapchap_posts p
  join public.chapchap_profiles a on a.id = p.author_id
  join public.chapchap_schools s on s.id = a.school_id
  where p.id = p_post and s.network_id = public.chapchap_my_network()
) $$;
revoke all on function public.chapchap_can_reference_post(uuid) from public;
grant execute on function public.chapchap_can_reference_post(uuid) to authenticated;

-- The code is checked server-side. Signup cannot choose a role or verification.
-- Store sha256(convert_to(code, 'UTF8')) in schools.invite_code_hash via an
-- administrator-only channel; never commit real codes or expose their hashes.
create function public.chapchap_enroll(p_school uuid, p_handle text, p_code text)
returns public.chapchap_profiles
language plpgsql security definer set search_path = ''
as $$
declare s public.chapchap_schools; result public.chapchap_profiles;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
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

alter table public.chapchap_networks enable row level security;
alter table public.chapchap_schools enable row level security;
alter table public.chapchap_profiles enable row level security;
alter table public.chapchap_posts enable row level security;
alter table public.chapchap_follows enable row level security;
alter table public.chapchap_post_likes enable row level security;
alter table public.chapchap_post_reposts enable row level security;
alter table public.chapchap_notifications enable row level security;
alter table public.chapchap_reports enable row level security;

-- A network is the boundary shared by its campuses. RLS is default-deny.
-- School catalog is public for enrollment, but its hash column is not granted.
create policy school_catalog on public.chapchap_schools for select to anon, authenticated using (true);
create policy network_profiles on public.chapchap_profiles for select to authenticated
  using (exists (select 1 from public.chapchap_schools s where s.id = school_id and s.network_id = public.chapchap_my_network()));
create policy update_own_profile on public.chapchap_profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
create policy network_posts on public.chapchap_posts for select to authenticated
  using (exists (select 1 from public.chapchap_profiles p where p.id = author_id));
create policy insert_own_post on public.chapchap_posts for insert to authenticated
  with check (author_id = auth.uid() and public.chapchap_my_network() is not null
    and public.chapchap_can_reference_post(root_id)
    and public.chapchap_can_reference_post(reply_to_id)
    and public.chapchap_can_reference_post(quote_id));
create policy update_own_post on public.chapchap_posts for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid() and public.chapchap_my_network() is not null
    and public.chapchap_can_reference_post(root_id)
    and public.chapchap_can_reference_post(reply_to_id)
    and public.chapchap_can_reference_post(quote_id));
create policy delete_own_post on public.chapchap_posts for delete to authenticated using (author_id = auth.uid());
create policy network_follows on public.chapchap_follows for select to authenticated
  using (exists (select 1 from public.chapchap_profiles p where p.id = follower_id));
create policy own_follows on public.chapchap_follows for insert to authenticated
  with check (follower_id = auth.uid() and public.chapchap_my_network() is not null
    and exists (select 1 from public.chapchap_profiles p where p.id = followed_id));
create policy delete_own_follows on public.chapchap_follows for delete to authenticated using (follower_id = auth.uid());
create policy network_likes on public.chapchap_post_likes for select to authenticated
  using (exists (select 1 from public.chapchap_posts p where p.id = post_id));
create policy own_likes on public.chapchap_post_likes for insert to authenticated
  with check (actor_id = auth.uid() and exists (select 1 from public.chapchap_posts p where p.id = post_id));
create policy delete_own_likes on public.chapchap_post_likes for delete to authenticated using (actor_id = auth.uid());
create policy network_reposts on public.chapchap_post_reposts for select to authenticated
  using (exists (select 1 from public.chapchap_posts p where p.id = post_id));
create policy own_reposts on public.chapchap_post_reposts for insert to authenticated
  with check (actor_id = auth.uid() and exists (select 1 from public.chapchap_posts p where p.id = post_id));
create policy delete_own_reposts on public.chapchap_post_reposts for delete to authenticated using (actor_id = auth.uid());
create policy own_notifications on public.chapchap_notifications for select to authenticated
  using (recipient_id = auth.uid() and public.chapchap_my_network() is not null);
create policy update_own_notifications on public.chapchap_notifications for update to authenticated
  using (recipient_id = auth.uid()) with check (recipient_id = auth.uid());
create policy own_reports on public.chapchap_reports for select to authenticated
  using (reporter_id = auth.uid() and public.chapchap_my_network() is not null);
create policy insert_own_report on public.chapchap_reports for insert to authenticated
  with check (reporter_id = auth.uid() and public.chapchap_my_network() is not null
    and (post_id is null or exists (select 1 from public.chapchap_posts p where p.id = post_id))
    and (subject_id is null or exists (select 1 from public.chapchap_profiles p where p.id = subject_id)));

-- Supabase may have default table grants. Revoke them before granting only the
-- necessary columns; otherwise table-wide SELECT would expose the invite hash.
revoke all on public.chapchap_networks, public.chapchap_schools, public.chapchap_profiles,
  public.chapchap_posts, public.chapchap_follows, public.chapchap_post_likes,
  public.chapchap_post_reposts, public.chapchap_notifications, public.chapchap_reports
  from public, anon, authenticated;
grant select (id, name, network_id, handle_suffix, created_at) on public.chapchap_schools to anon, authenticated;
grant select on public.chapchap_profiles, public.chapchap_posts, public.chapchap_follows,
  public.chapchap_post_likes, public.chapchap_post_reposts, public.chapchap_notifications, public.chapchap_reports to authenticated;
grant update (display_name) on public.chapchap_profiles to authenticated;
grant insert (author_id, body, feed_topic, root_id, reply_to_id, quote_id), update (body, feed_topic, root_id, reply_to_id, quote_id), delete on public.chapchap_posts to authenticated;
grant insert, delete on public.chapchap_follows, public.chapchap_post_likes, public.chapchap_post_reposts to authenticated;
grant update (read_at) on public.chapchap_notifications to authenticated;
grant insert (reporter_id, post_id, subject_id, reason) on public.chapchap_reports to authenticated;

insert into public.chapchap_networks (id, name)
values ('b7ca6166-ff16-4671-b2c9-638086fc32a8', 'Naalya Schools');
insert into public.chapchap_schools (network_id, name, handle_suffix) values
  ('b7ca6166-ff16-4671-b2c9-638086fc32a8', 'Naalya SS Namugongo', '.naalyass.ug'),
  ('b7ca6166-ff16-4671-b2c9-638086fc32a8', 'Naalya SS Bweyogerere', '.bweyogerere.naalyass.ug'),
  ('b7ca6166-ff16-4671-b2c9-638086fc32a8', 'Naalya SS Lugazi', '.lugazi.naalyass.ug'),
  ('b7ca6166-ff16-4671-b2c9-638086fc32a8', 'Hillside Primary Naalya', '.hillside.ug'),
  ('b7ca6166-ff16-4671-b2c9-638086fc32a8', 'Quality International School', '.quality.ug'),
  ('b7ca6166-ff16-4671-b2c9-638086fc32a8', 'Vienna College Namugongo', '.viennacollege.ug');
