-- Direct, one-to-one ChapChap chat, push-token persistence, and block-aware
-- conversation rules. Group conversations intentionally have no table or RPC.
-- All chat writes use SECURITY DEFINER RPCs which derive the actor from auth.uid();
-- table writes are not granted to authenticated clients.

create sequence public.chapchap_chat_revision_seq as bigint;

create table public.chapchap_chat_convos (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.chapchap_schools(id) on delete cascade,
  member_a uuid not null references public.chapchap_profiles(id) on delete cascade,
  member_b uuid not null references public.chapchap_profiles(id) on delete cascade,
  rev bigint not null default 0,
  last_message_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (member_a < member_b),
  unique (member_a, member_b)
);

create table public.chapchap_chat_members (
  convo_id uuid not null references public.chapchap_chat_convos(id) on delete cascade,
  user_id uuid not null references public.chapchap_profiles(id) on delete cascade,
  status text not null default 'accepted' check (status in ('request', 'accepted')),
  muted boolean not null default false,
  unread_count integer not null default 0 check (unread_count >= 0),
  last_read_rev bigint not null default 0,
  last_activity_rev bigint not null default 0,
  left_at timestamptz,
  joined_at timestamptz not null default now(),
  primary key (convo_id, user_id)
);

create table public.chapchap_chat_messages (
  id uuid primary key default gen_random_uuid(),
  convo_id uuid not null references public.chapchap_chat_convos(id) on delete cascade,
  sender_id uuid not null references public.chapchap_profiles(id) on delete cascade,
  rev bigint not null,
  text text not null check (char_length(text) <= 10000),
  embed jsonb,
  facets jsonb not null default '[]'::jsonb check (jsonb_typeof(facets) = 'array'),
  reply_to_id uuid references public.chapchap_chat_messages(id) on delete set null,
  sent_at timestamptz not null default now(),
  unique (convo_id, rev)
);

alter table public.chapchap_chat_convos
  add constraint chapchap_chat_convos_last_message_fk
  foreign key (last_message_id)
  references public.chapchap_chat_messages(id)
  on delete set null;

create table public.chapchap_chat_message_hidden (
  convo_id uuid not null references public.chapchap_chat_convos(id) on delete cascade,
  message_id uuid not null references public.chapchap_chat_messages(id) on delete cascade,
  user_id uuid not null references public.chapchap_profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

create table public.chapchap_chat_reactions (
  convo_id uuid not null references public.chapchap_chat_convos(id) on delete cascade,
  message_id uuid not null references public.chapchap_chat_messages(id) on delete cascade,
  user_id uuid not null references public.chapchap_profiles(id) on delete cascade,
  value text not null check (char_length(value) between 1 and 64),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id, value)
);

-- Internal event rows are per-viewer. `rev` is a padded, globally increasing
-- integer when serialized, so the client's string cursor comparisons are safe.
create table public.chapchap_chat_logs (
  user_id uuid not null references public.chapchap_profiles(id) on delete cascade,
  rev bigint not null,
  convo_id uuid not null references public.chapchap_chat_convos(id) on delete cascade,
  event_type text not null check (event_type in (
    'begin', 'accept', 'leave', 'mute', 'unmute', 'create_message',
    'delete_message', 'read', 'add_reaction', 'remove_reaction'
  )),
  message_id uuid references public.chapchap_chat_messages(id) on delete cascade,
  actor_id uuid references public.chapchap_profiles(id) on delete cascade,
  value text,
  created_at timestamptz not null default now(),
  primary key (user_id, rev)
);

create table public.chapchap_chat_declarations (
  user_id uuid primary key references public.chapchap_profiles(id) on delete cascade,
  allow_incoming text not null check (allow_incoming in ('all', 'none', 'following')),
  allow_group_invites text check (
    allow_group_invites is null or allow_group_invites in ('all', 'none', 'following')
  ),
  updated_at timestamptz not null default now()
);

-- `rkey` is the app.bsky.graph.block record key; blocked subjects are stored as
-- local profile ids so neither a forged DID nor a cross-school block can pass.
create table public.chapchap_blocks (
  blocker_id uuid not null references public.chapchap_profiles(id) on delete cascade,
  blocked_id uuid not null references public.chapchap_profiles(id) on delete cascade,
  rkey text not null,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  unique (blocker_id, rkey),
  check (blocker_id <> blocked_id),
  check (rkey ~ '^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$')
);

-- Tokens are private server-side data. Clients may register/unregister them via
-- RPC but cannot read the table (even their own rows).
create table public.chapchap_push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.chapchap_profiles(id) on delete cascade,
  token text not null check (char_length(token) between 1 and 4096),
  platform text not null check (platform in ('ios', 'android', 'web')),
  app_id text not null check (char_length(app_id) between 1 and 255),
  service_did text not null check (service_did like 'did:%'),
  age_restricted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, platform, app_id, token)
);

create index chapchap_chat_members_user_activity_idx
  on public.chapchap_chat_members (user_id, last_activity_rev desc)
  where left_at is null;
create index chapchap_chat_messages_convo_rev_idx
  on public.chapchap_chat_messages (convo_id, rev desc);
create index chapchap_chat_logs_user_rev_idx
  on public.chapchap_chat_logs (user_id, rev);
create index chapchap_blocks_blocked_idx
  on public.chapchap_blocks (blocked_id, blocker_id);

-- RLS helpers avoid recursive table policies and expose only the current user's
-- same-school/member relationship.
create or replace function public.chapchap_chat_is_member(p_convo_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1
    from public.chapchap_chat_members m
    where m.convo_id = p_convo_id
      and m.user_id = auth.uid()
      and m.left_at is null
  )
$$;

create or replace function public.chapchap_chat_same_school_user(p_user_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1
    from public.chapchap_profiles viewer
    join public.chapchap_profiles target on target.school_id = viewer.school_id
    where viewer.id = auth.uid()
      and target.id = p_user_id
  )
$$;

revoke all on function public.chapchap_chat_is_member(uuid) from public, anon;
revoke all on function public.chapchap_chat_same_school_user(uuid) from public, anon;
grant execute on function public.chapchap_chat_is_member(uuid) to authenticated;
grant execute on function public.chapchap_chat_same_school_user(uuid) to authenticated;

alter table public.chapchap_chat_convos enable row level security;
alter table public.chapchap_chat_members enable row level security;
alter table public.chapchap_chat_messages enable row level security;
alter table public.chapchap_chat_message_hidden enable row level security;
alter table public.chapchap_chat_reactions enable row level security;
alter table public.chapchap_chat_logs enable row level security;
alter table public.chapchap_chat_declarations enable row level security;
alter table public.chapchap_blocks enable row level security;
alter table public.chapchap_push_tokens enable row level security;

create policy chapchap_chat_convos_member_read
  on public.chapchap_chat_convos for select to authenticated
  using (public.chapchap_chat_is_member(id));
create policy chapchap_chat_members_member_read
  on public.chapchap_chat_members for select to authenticated
  using (public.chapchap_chat_is_member(convo_id));
create policy chapchap_chat_messages_member_read
  on public.chapchap_chat_messages for select to authenticated
  using (public.chapchap_chat_is_member(convo_id));
create policy chapchap_chat_hidden_owner_read
  on public.chapchap_chat_message_hidden for select to authenticated
  using (user_id = auth.uid() and public.chapchap_chat_is_member(convo_id));
create policy chapchap_chat_reactions_member_read
  on public.chapchap_chat_reactions for select to authenticated
  using (public.chapchap_chat_is_member(convo_id));
create policy chapchap_chat_logs_owner_read
  on public.chapchap_chat_logs for select to authenticated
  using (user_id = auth.uid());
create policy chapchap_chat_declarations_same_school_read
  on public.chapchap_chat_declarations for select to authenticated
  using (public.chapchap_chat_same_school_user(user_id));
create policy chapchap_blocks_owner_read
  on public.chapchap_blocks for select to authenticated
  using (blocker_id = auth.uid());
-- Push-token rows intentionally have no client-facing policy.

revoke all on public.chapchap_chat_convos, public.chapchap_chat_members,
  public.chapchap_chat_messages, public.chapchap_chat_message_hidden,
  public.chapchap_chat_reactions, public.chapchap_chat_logs,
  public.chapchap_chat_declarations, public.chapchap_blocks,
  public.chapchap_push_tokens from public, anon, authenticated;
grant select on public.chapchap_chat_convos, public.chapchap_chat_members,
  public.chapchap_chat_messages, public.chapchap_chat_message_hidden,
  public.chapchap_chat_reactions, public.chapchap_chat_logs,
  public.chapchap_chat_declarations, public.chapchap_blocks to authenticated;

-- Return the reason required by getConvoForMembers. This is also used by the
-- availability query, which exposes only the boolean and never the reason.
create or replace function public.chapchap_chat_check_direct(p_other uuid)
returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_school uuid;
  v_other_school uuid;
  v_allow text := 'following';
begin
  if v_user is null then return 'not_authorized'; end if;
  select school_id into v_school from public.chapchap_profiles where id = v_user;
  if not found then return 'not_authorized'; end if;
  if p_other is null or p_other = v_user then return 'recipient_not_found'; end if;
  select school_id into v_other_school from public.chapchap_profiles where id = p_other;
  if not found or v_other_school is distinct from v_school then
    return 'recipient_not_found';
  end if;

  if exists (
    select 1 from public.chapchap_blocks b
    where b.blocker_id = p_other and b.blocked_id = v_user
  ) then return 'blocked_actor'; end if;
  if exists (
    select 1 from public.chapchap_blocks b
    where b.blocker_id = v_user and b.blocked_id = p_other
  ) then return 'blocked_subject'; end if;

  select d.allow_incoming into v_allow
    from public.chapchap_chat_declarations d where d.user_id = p_other;
  if not found then v_allow := 'following'; end if;
  if v_allow = 'none' then return 'messages_disabled'; end if;
  -- "People I follow" is the recipient's setting: the recipient must follow
  -- the sender. This is also the `viewer.followedBy` check used by the UI.
  if v_allow = 'following' and not exists (
    select 1 from public.chapchap_follows f
    where f.follower_id = p_other and f.followed_id = v_user
  ) then return 'not_followed_by_sender'; end if;
  return 'ok';
end $$;

create or replace function public.chapchap_chat_start_direct(p_other uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_school uuid;
  v_other_school uuid;
  v_low uuid;
  v_high uuid;
  v_convo uuid;
  v_code text;
  v_status boolean;
  v_rev bigint;
  v_restored integer;
begin
  if v_user is null then raise exception using message = 'CHAPCHAP_CHAT_NOT_AUTHORIZED'; end if;
  select school_id into v_school from public.chapchap_profiles where id = v_user;
  if not found then raise exception using message = 'CHAPCHAP_CHAT_NOT_AUTHORIZED'; end if;
  if p_other is null or p_other = v_user then
    raise exception using message = 'CHAPCHAP_CHAT_RECIPIENT_NOT_FOUND';
  end if;
  select school_id into v_other_school from public.chapchap_profiles where id = p_other;
  if not found or v_other_school is distinct from v_school then
    raise exception using message = 'CHAPCHAP_CHAT_RECIPIENT_NOT_FOUND';
  end if;

  v_low := least(v_user, p_other);
  v_high := greatest(v_user, p_other);

  -- Blocking applies to existing conversations too. Incoming preferences do
  -- not revoke an already-started conversation (see Settings copy in the app).
  if exists (
    select 1 from public.chapchap_blocks b
    where b.blocker_id = p_other and b.blocked_id = v_user
  ) then raise exception using message = 'CHAPCHAP_CHAT_BLOCKED_ACTOR'; end if;
  if exists (
    select 1 from public.chapchap_blocks b
    where b.blocker_id = v_user and b.blocked_id = p_other
  ) then raise exception using message = 'CHAPCHAP_CHAT_BLOCKED_SUBJECT'; end if;

  select c.id into v_convo
    from public.chapchap_chat_convos c
    where c.member_a = v_low and c.member_b = v_high
    for update;
  if found then
    update public.chapchap_chat_members
      set left_at = null
      where convo_id = v_convo and left_at is not null;
    get diagnostics v_restored = row_count;
    if v_restored > 0 then
      v_rev := nextval('public.chapchap_chat_revision_seq'::regclass);
      update public.chapchap_chat_convos
        set rev = v_rev, updated_at = clock_timestamp()
        where id = v_convo;
      insert into public.chapchap_chat_logs (user_id, rev, convo_id, event_type)
        select m.user_id, v_rev, v_convo, 'begin'
        from public.chapchap_chat_members m where m.convo_id = v_convo;
    end if;
    return v_convo;
  end if;

  v_code := public.chapchap_chat_check_direct(p_other);
  if v_code <> 'ok' then
    case v_code
      when 'blocked_actor' then raise exception using message = 'CHAPCHAP_CHAT_BLOCKED_ACTOR';
      when 'blocked_subject' then raise exception using message = 'CHAPCHAP_CHAT_BLOCKED_SUBJECT';
      when 'messages_disabled' then raise exception using message = 'CHAPCHAP_CHAT_MESSAGES_DISABLED';
      when 'not_followed_by_sender' then raise exception using message = 'CHAPCHAP_CHAT_NOT_FOLLOWED_BY_SENDER';
      when 'recipient_not_found' then raise exception using message = 'CHAPCHAP_CHAT_RECIPIENT_NOT_FOUND';
      else raise exception using message = 'CHAPCHAP_CHAT_NOT_AUTHORIZED';
    end case;
  end if;

  v_rev := nextval('public.chapchap_chat_revision_seq'::regclass);
  insert into public.chapchap_chat_convos (school_id, member_a, member_b, rev)
    values (v_school, v_low, v_high, v_rev)
    on conflict (member_a, member_b) do nothing
    returning id into v_convo;
  if v_convo is null then
    select c.id into v_convo from public.chapchap_chat_convos c
      where c.member_a = v_low and c.member_b = v_high;
    return v_convo;
  end if;

  select exists (
    select 1 from public.chapchap_follows f
    where f.follower_id = p_other and f.followed_id = v_user
  ) into v_status;
  insert into public.chapchap_chat_members (
    convo_id, user_id, status, unread_count, last_read_rev, last_activity_rev
  ) values
    (v_convo, v_user, 'accepted', 0, 0, v_rev),
    (v_convo, p_other, case when v_status then 'accepted' else 'request' end, 0, 0, v_rev);
  insert into public.chapchap_chat_logs (user_id, rev, convo_id, event_type)
    values (v_user, v_rev, v_convo, 'begin'), (p_other, v_rev, v_convo, 'begin');
  return v_convo;
end $$;

create or replace function public.chapchap_chat_send_message(
  p_convo_id uuid,
  p_message jsonb
) returns table(message_id uuid, rev bigint, sent_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_convo public.chapchap_chat_convos%rowtype;
  v_member public.chapchap_chat_members%rowtype;
  v_other uuid;
  v_text text;
  v_embed jsonb;
  v_facets jsonb;
  v_reply_id uuid;
  v_message_id uuid := gen_random_uuid();
  v_rev bigint;
  v_restored integer;
  v_sent_at timestamptz := clock_timestamp();
begin
  if v_user is null then raise exception using message = 'CHAPCHAP_CHAT_NOT_AUTHORIZED'; end if;
  select c.* into v_convo
    from public.chapchap_chat_convos c
    join public.chapchap_chat_members m on m.convo_id = c.id
    where c.id = p_convo_id and m.user_id = v_user
    for update of c;
  if not found then raise exception using message = 'CHAPCHAP_CHAT_INVALID_CONVO'; end if;
  select m.* into v_member from public.chapchap_chat_members m
    where m.convo_id = p_convo_id and m.user_id = v_user;
  select m.user_id into v_other from public.chapchap_chat_members m
    where m.convo_id = p_convo_id and m.user_id <> v_user limit 1;
  if v_other is null then raise exception using message = 'CHAPCHAP_CHAT_INVALID_CONVO'; end if;
  if exists (
    select 1 from public.chapchap_blocks b
    where (b.blocker_id = v_user and b.blocked_id = v_other)
       or (b.blocker_id = v_other and b.blocked_id = v_user)
  ) then raise exception using message = 'CHAPCHAP_CHAT_BLOCKED_ACTOR'; end if;
  if jsonb_typeof(p_message) is distinct from 'object'
     or jsonb_typeof(p_message -> 'text') is distinct from 'string' then
    raise exception using message = 'CHAPCHAP_CHAT_INVALID_REQUEST';
  end if;
  v_text := p_message ->> 'text';
  if char_length(v_text) > 10000 then
    raise exception using message = 'CHAPCHAP_CHAT_INVALID_REQUEST';
  end if;

  if p_message ? 'embed' then
    if jsonb_typeof(p_message -> 'embed') is distinct from 'object'
       or p_message -> 'embed' ->> '$type' is distinct from 'app.bsky.embed.record' then
      raise exception using message = 'CHAPCHAP_CHAT_INVALID_REQUEST';
    end if;
    -- Direct conversations support shared post records. Group-only join links
    -- are intentionally rejected while group chat remains disabled.
    v_embed := p_message -> 'embed';
  end if;
  if p_message ? 'facets' then
    v_facets := p_message -> 'facets';
    if jsonb_typeof(v_facets) is distinct from 'array' then
      raise exception using message = 'CHAPCHAP_CHAT_INVALID_REQUEST';
    end if;
  else
    v_facets := '[]'::jsonb;
  end if;
  if p_message ? 'replyTo' then
    if jsonb_typeof(p_message -> 'replyTo') is distinct from 'object' then
      raise exception using message = 'CHAPCHAP_CHAT_INVALID_REQUEST';
    end if;
    begin
      v_reply_id := (p_message -> 'replyTo' ->> 'messageId')::uuid;
    exception when others then
      raise exception using message = 'CHAPCHAP_CHAT_REPLY_TARGET_NOT_FOUND';
    end;
    if not exists (
      select 1 from public.chapchap_chat_messages m
      where m.id = v_reply_id and m.convo_id = p_convo_id
    ) then raise exception using message = 'CHAPCHAP_CHAT_REPLY_TARGET_NOT_FOUND'; end if;
  end if;

  -- A direct conversation can be restarted after a member leaves. Restore both
  -- member rows and emit begin events before the new message so open clients
  -- reinsert it into their conversation list.
  update public.chapchap_chat_members
    set left_at = null
    where convo_id = p_convo_id and left_at is not null;
  get diagnostics v_restored = row_count;
  if v_restored > 0 then
    v_rev := nextval('public.chapchap_chat_revision_seq'::regclass);
    update public.chapchap_chat_convos
      set rev = v_rev, updated_at = v_sent_at
      where id = p_convo_id;
    insert into public.chapchap_chat_logs (user_id, rev, convo_id, event_type)
      select m.user_id, v_rev, p_convo_id, 'begin'
      from public.chapchap_chat_members m where m.convo_id = p_convo_id;
  end if;

  if v_member.status = 'request' then
    v_rev := nextval('public.chapchap_chat_revision_seq'::regclass);
    update public.chapchap_chat_members
      set status = 'accepted', unread_count = 0
      where convo_id = p_convo_id and user_id = v_user;
    update public.chapchap_chat_convos
      set rev = v_rev, updated_at = v_sent_at
      where id = p_convo_id;
    insert into public.chapchap_chat_logs (user_id, rev, convo_id, event_type)
      values (v_user, v_rev, p_convo_id, 'accept');
  end if;

  v_rev := nextval('public.chapchap_chat_revision_seq'::regclass);
  insert into public.chapchap_chat_messages (
    id, convo_id, sender_id, rev, text, embed, facets, reply_to_id, sent_at
  ) values (
    v_message_id, p_convo_id, v_user, v_rev, v_text, v_embed, v_facets,
    v_reply_id, v_sent_at
  );
  update public.chapchap_chat_convos
    set rev = v_rev, last_message_id = v_message_id, updated_at = v_sent_at
    where id = p_convo_id;
  update public.chapchap_chat_members
    set left_at = null,
        last_activity_rev = v_rev,
        unread_count = case when user_id = v_user then unread_count else unread_count + 1 end
    where convo_id = p_convo_id;
  insert into public.chapchap_chat_logs (
    user_id, rev, convo_id, event_type, message_id, actor_id, created_at
  ) select m.user_id, v_rev, p_convo_id, 'create_message', v_message_id, v_user, v_sent_at
    from public.chapchap_chat_members m where m.convo_id = p_convo_id;
  return query select v_message_id, v_rev, v_sent_at;
end $$;

-- Batch retries are atomic. A transport error must not leave a prefix of the
-- pending messages committed and then duplicate that prefix on retry.
create or replace function public.chapchap_chat_send_message_batch(p_items jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_item jsonb;
  v_convo_id uuid;
  v_sent record;
  v_result jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception using message = 'CHAPCHAP_CHAT_INVALID_REQUEST';
  end if;
  if jsonb_array_length(p_items) > 100 then
    raise exception using message = 'CHAPCHAP_CHAT_INVALID_REQUEST';
  end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    begin
      v_convo_id := (v_item ->> 'convoId')::uuid;
    exception when others then
      raise exception using message = 'CHAPCHAP_CHAT_INVALID_CONVO';
    end;
    if jsonb_typeof(v_item -> 'message') is distinct from 'object' then
      raise exception using message = 'CHAPCHAP_CHAT_INVALID_REQUEST';
    end if;
    select * into v_sent
      from public.chapchap_chat_send_message(v_convo_id, v_item -> 'message');
    v_result := v_result || jsonb_build_array(jsonb_build_object(
      'convoId', v_convo_id,
      'messageId', v_sent.message_id,
      'rev', v_sent.rev,
      'sentAt', v_sent.sent_at
    ));
  end loop;
  return v_result;
end $$;

create or replace function public.chapchap_chat_update_read(
  p_convo_id uuid,
  p_message_id uuid default null
) returns table(rev bigint, updated boolean, message_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_member public.chapchap_chat_members%rowtype;
  v_convo public.chapchap_chat_convos%rowtype;
  v_target_id uuid;
  v_target_rev bigint;
  v_effective_rev bigint;
  v_unread integer;
  v_rev bigint;
begin
  select c.* into v_convo from public.chapchap_chat_convos c
    join public.chapchap_chat_members m on m.convo_id = c.id
    where c.id = p_convo_id and m.user_id = v_user and m.left_at is null
    for update of c;
  if not found then raise exception using message = 'CHAPCHAP_CHAT_INVALID_CONVO'; end if;
  select m.* into v_member from public.chapchap_chat_members m
    where m.convo_id = p_convo_id and m.user_id = v_user and m.left_at is null
    for update;
  v_target_id := coalesce(p_message_id, v_convo.last_message_id);
  if v_target_id is null then
    return query select v_convo.rev, false, null::uuid;
    return;
  end if;
  select m.rev into v_target_rev from public.chapchap_chat_messages m
    where m.id = v_target_id and m.convo_id = p_convo_id;
  if not found then raise exception using message = 'CHAPCHAP_CHAT_INVALID_CONVO'; end if;
  v_effective_rev := greatest(v_member.last_read_rev, v_target_rev);
  select count(*)::integer into v_unread
    from public.chapchap_chat_messages m
    where m.convo_id = p_convo_id
      and m.sender_id <> v_user
      and m.rev > v_effective_rev
      and not exists (
        select 1 from public.chapchap_chat_message_hidden h
        where h.message_id = m.id and h.user_id = v_user
      );
  if v_effective_rev = v_member.last_read_rev and v_unread = v_member.unread_count then
    return query select v_convo.rev, false, v_target_id;
    return;
  end if;
  v_rev := nextval('public.chapchap_chat_revision_seq'::regclass);
  update public.chapchap_chat_members
    set last_read_rev = v_effective_rev, unread_count = v_unread
    where convo_id = p_convo_id and user_id = v_user;
  update public.chapchap_chat_convos
    set rev = v_rev, updated_at = clock_timestamp()
    where id = p_convo_id;
  insert into public.chapchap_chat_logs (user_id, rev, convo_id, event_type, message_id)
    values (v_user, v_rev, p_convo_id, 'read', v_target_id);
  return query select v_rev, true, v_target_id;
end $$;

create or replace function public.chapchap_chat_update_all_read(p_status text default null)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_item record;
  v_target_rev bigint;
  v_rev bigint;
  v_count integer := 0;
begin
  if v_user is null then raise exception using message = 'CHAPCHAP_CHAT_NOT_AUTHORIZED'; end if;
  if p_status is not null and p_status not in ('request', 'accepted') then
    raise exception using message = 'CHAPCHAP_CHAT_INVALID_REQUEST';
  end if;
  for v_item in
    select m.convo_id, c.last_message_id, m.last_read_rev
      from public.chapchap_chat_members m
      join public.chapchap_chat_convos c on c.id = m.convo_id
      where m.user_id = v_user and m.left_at is null and m.unread_count > 0
        and (p_status is null or m.status = p_status)
      for update of m, c
  loop
    if v_item.last_message_id is null then continue; end if;
    select m.rev into v_target_rev from public.chapchap_chat_messages m
      where m.id = v_item.last_message_id;
    v_rev := nextval('public.chapchap_chat_revision_seq'::regclass);
    update public.chapchap_chat_members
      set last_read_rev = greatest(last_read_rev, v_target_rev), unread_count = 0
      where convo_id = v_item.convo_id and user_id = v_user;
    update public.chapchap_chat_convos
      set rev = v_rev, updated_at = clock_timestamp()
      where id = v_item.convo_id;
    insert into public.chapchap_chat_logs (user_id, rev, convo_id, event_type, message_id)
      values (v_user, v_rev, v_item.convo_id, 'read', v_item.last_message_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

create or replace function public.chapchap_chat_accept_convo(p_convo_id uuid)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_status text;
  v_rev bigint;
begin
  select m.status into v_status from public.chapchap_chat_members m
    where m.convo_id = p_convo_id and m.user_id = v_user and m.left_at is null
    for update;
  if not found then raise exception using message = 'CHAPCHAP_CHAT_INVALID_CONVO'; end if;
  if v_status = 'accepted' then return null; end if;
  v_rev := nextval('public.chapchap_chat_revision_seq'::regclass);
  update public.chapchap_chat_members
    set status = 'accepted', unread_count = 0
    where convo_id = p_convo_id and user_id = v_user;
  update public.chapchap_chat_convos
    set rev = v_rev, updated_at = clock_timestamp()
    where id = p_convo_id;
  insert into public.chapchap_chat_logs (user_id, rev, convo_id, event_type)
    values (v_user, v_rev, p_convo_id, 'accept');
  return v_rev;
end $$;

create or replace function public.chapchap_chat_set_muted(p_convo_id uuid, p_muted boolean)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_muted boolean;
  v_rev bigint;
begin
  select m.muted into v_muted from public.chapchap_chat_members m
    where m.convo_id = p_convo_id and m.user_id = v_user and m.left_at is null
    for update;
  if not found then raise exception using message = 'CHAPCHAP_CHAT_INVALID_CONVO'; end if;
  if p_muted is null then raise exception using message = 'CHAPCHAP_CHAT_INVALID_REQUEST'; end if;
  if v_muted = p_muted then return null; end if;
  v_rev := nextval('public.chapchap_chat_revision_seq'::regclass);
  update public.chapchap_chat_members set muted = p_muted
    where convo_id = p_convo_id and user_id = v_user;
  update public.chapchap_chat_convos
    set rev = v_rev, updated_at = clock_timestamp()
    where id = p_convo_id;
  insert into public.chapchap_chat_logs (user_id, rev, convo_id, event_type)
    values (v_user, v_rev, p_convo_id, case when p_muted then 'mute' else 'unmute' end);
  return v_rev;
end $$;

create or replace function public.chapchap_chat_leave_convo(p_convo_id uuid)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_left_at timestamptz;
  v_rev bigint;
begin
  select m.left_at into v_left_at from public.chapchap_chat_members m
    where m.convo_id = p_convo_id and m.user_id = v_user
    for update;
  if not found then raise exception using message = 'CHAPCHAP_CHAT_INVALID_CONVO'; end if;
  if v_left_at is not null then raise exception using message = 'CHAPCHAP_CHAT_ALREADY_LEFT'; end if;
  v_rev := nextval('public.chapchap_chat_revision_seq'::regclass);
  update public.chapchap_chat_members
    set left_at = clock_timestamp(), unread_count = 0
    where convo_id = p_convo_id and user_id = v_user;
  update public.chapchap_chat_convos
    set rev = v_rev, updated_at = clock_timestamp()
    where id = p_convo_id;
  insert into public.chapchap_chat_logs (user_id, rev, convo_id, event_type)
    values (v_user, v_rev, p_convo_id, 'leave');
  return v_rev;
end $$;

create or replace function public.chapchap_chat_delete_message_for_self(
  p_convo_id uuid,
  p_message_id uuid
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_rev bigint;
begin
  if not public.chapchap_chat_is_member(p_convo_id) then
    raise exception using message = 'CHAPCHAP_CHAT_INVALID_CONVO';
  end if;
  if not exists (
    select 1 from public.chapchap_chat_messages m
    where m.id = p_message_id and m.convo_id = p_convo_id
  ) then raise exception using message = 'CHAPCHAP_CHAT_MESSAGE_DELETE_NOT_ALLOWED'; end if;
  insert into public.chapchap_chat_message_hidden (convo_id, message_id, user_id)
    values (p_convo_id, p_message_id, v_user)
    on conflict (message_id, user_id) do nothing;
  if not found then return null; end if;
  v_rev := nextval('public.chapchap_chat_revision_seq'::regclass);
  update public.chapchap_chat_convos
    set rev = v_rev, updated_at = clock_timestamp()
    where id = p_convo_id;
  insert into public.chapchap_chat_logs (
    user_id, rev, convo_id, event_type, message_id, actor_id
  ) values (v_user, v_rev, p_convo_id, 'delete_message', p_message_id, v_user);
  return v_rev;
end $$;

create or replace function public.chapchap_chat_set_reaction(
  p_convo_id uuid,
  p_message_id uuid,
  p_value text,
  p_add boolean
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_message public.chapchap_chat_messages%rowtype;
  v_exists boolean;
  v_count integer;
  v_rev bigint;
  v_created_at timestamptz := clock_timestamp();
  v_event text;
begin
  if not public.chapchap_chat_is_member(p_convo_id) then
    raise exception using message = 'CHAPCHAP_CHAT_INVALID_CONVO';
  end if;
  if p_add is null then raise exception using message = 'CHAPCHAP_CHAT_INVALID_REQUEST'; end if;
  if p_value is null or char_length(p_value) not between 1 and 64 then
    raise exception using message = 'CHAPCHAP_CHAT_REACTION_INVALID_VALUE';
  end if;
  select m.* into v_message from public.chapchap_chat_messages m
    where m.id = p_message_id and m.convo_id = p_convo_id;
  if not found then raise exception using message = 'CHAPCHAP_CHAT_INVALID_CONVO'; end if;
  if exists (
    select 1 from public.chapchap_chat_message_hidden h
    where h.message_id = p_message_id and h.user_id = v_user
  ) then raise exception using message = 'CHAPCHAP_CHAT_REACTION_MESSAGE_DELETED'; end if;
  select exists (
    select 1 from public.chapchap_chat_reactions r
    where r.message_id = p_message_id and r.user_id = v_user and r.value = p_value
  ) into v_exists;
  if p_add and v_exists then return v_message.rev; end if;
  if not p_add and not v_exists then return v_message.rev; end if;
  if p_add then
    select count(*)::integer into v_count from public.chapchap_chat_reactions r
      where r.message_id = p_message_id and r.user_id = v_user;
    if v_count >= 20 then raise exception using message = 'CHAPCHAP_CHAT_REACTION_LIMIT_REACHED'; end if;
    insert into public.chapchap_chat_reactions (
      convo_id, message_id, user_id, value, created_at
    ) values (p_convo_id, p_message_id, v_user, p_value, v_created_at);
    v_event := 'add_reaction';
  else
    delete from public.chapchap_chat_reactions r
      where r.message_id = p_message_id and r.user_id = v_user and r.value = p_value;
    v_event := 'remove_reaction';
  end if;
  v_rev := nextval('public.chapchap_chat_revision_seq'::regclass);
  update public.chapchap_chat_convos
    set rev = v_rev, updated_at = v_created_at
    where id = p_convo_id;
  insert into public.chapchap_chat_logs (
    user_id, rev, convo_id, event_type, message_id, actor_id, value, created_at
  ) select m.user_id, v_rev, p_convo_id, v_event, p_message_id, v_user, p_value, v_created_at
    from public.chapchap_chat_members m where m.convo_id = p_convo_id and m.left_at is null;
  return v_rev;
end $$;

create or replace function public.chapchap_chat_unread_counts()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_accepted integer := 0;
  v_requests integer := 0;
begin
  if auth.uid() is null then
    return jsonb_build_object('unreadAcceptedConvos', 0, 'unreadRequestConvos', 0);
  end if;
  select least(100, count(*) filter (where m.status = 'accepted'))::integer,
         least(100, count(*) filter (where m.status = 'request'))::integer
    into v_accepted, v_requests
    from public.chapchap_chat_members m
    where m.user_id = auth.uid()
      and m.left_at is null
      and m.muted = false
      and m.unread_count > 0;
  return jsonb_build_object(
    'unreadAcceptedConvos', coalesce(v_accepted, 0),
    'unreadRequestConvos', coalesce(v_requests, 0)
  );
end $$;

create or replace function public.chapchap_chat_put_declaration(
  p_allow_incoming text,
  p_allow_group_invites text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or not exists (
    select 1 from public.chapchap_profiles p where p.id = v_user
  ) then raise exception using message = 'CHAPCHAP_CHAT_NOT_AUTHORIZED'; end if;
  if p_allow_incoming is null
     or p_allow_incoming not in ('all', 'none', 'following')
     or (p_allow_group_invites is not null
         and p_allow_group_invites not in ('all', 'none', 'following')) then
    raise exception using message = 'CHAPCHAP_CHAT_INVALID_REQUEST';
  end if;
  insert into public.chapchap_chat_declarations (
    user_id, allow_incoming, allow_group_invites, updated_at
  ) values (v_user, p_allow_incoming, p_allow_group_invites, clock_timestamp())
  on conflict (user_id) do update set
    allow_incoming = excluded.allow_incoming,
    allow_group_invites = excluded.allow_group_invites,
    updated_at = excluded.updated_at;
end $$;

create or replace function public.chapchap_chat_delete_declaration()
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception using message = 'CHAPCHAP_CHAT_NOT_AUTHORIZED'; end if;
  delete from public.chapchap_chat_declarations where user_id = auth.uid();
end $$;

create or replace function public.chapchap_block_actor(
  p_target uuid,
  p_rkey text,
  p_created_at timestamptz
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_school uuid;
  v_target_school uuid;
  v_convo record;
  v_rev bigint;
  v_rows integer;
begin
  if v_user is null then raise exception using message = 'CHAPCHAP_CHAT_NOT_AUTHORIZED'; end if;
  select school_id into v_school from public.chapchap_profiles where id = v_user;
  if not found then raise exception using message = 'CHAPCHAP_CHAT_NOT_AUTHORIZED'; end if;
  if p_target is null or p_target = v_user then
    raise exception using message = 'CHAPCHAP_CHAT_RECIPIENT_NOT_FOUND';
  end if;
  select school_id into v_target_school from public.chapchap_profiles where id = p_target;
  if not found or v_target_school is distinct from v_school then
    raise exception using message = 'CHAPCHAP_CHAT_RECIPIENT_NOT_FOUND';
  end if;
  if p_rkey is null
     or p_rkey !~ '^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$' then
    raise exception using message = 'CHAPCHAP_CHAT_INVALID_REQUEST';
  end if;

  insert into public.chapchap_blocks (blocker_id, blocked_id, rkey, created_at)
    values (v_user, p_target, p_rkey, coalesce(p_created_at, clock_timestamp()))
    on conflict (blocker_id, blocked_id) do update set
      rkey = excluded.rkey, created_at = excluded.created_at;

  -- Blocking hides and leaves the direct conversation for both participants.
  -- The per-viewer log keeps open clients' request/list caches in sync.
  for v_convo in
    select c.id from public.chapchap_chat_convos c
      where c.member_a = least(v_user, p_target) and c.member_b = greatest(v_user, p_target)
  loop
    v_rev := nextval('public.chapchap_chat_revision_seq'::regclass);
    update public.chapchap_chat_members
      set left_at = coalesce(left_at, clock_timestamp()), unread_count = 0
      where convo_id = v_convo.id and user_id in (v_user, p_target) and left_at is null;
    get diagnostics v_rows = row_count;
    if v_rows > 0 then
      update public.chapchap_chat_convos
        set rev = v_rev, updated_at = clock_timestamp()
        where id = v_convo.id;
      insert into public.chapchap_chat_logs (user_id, rev, convo_id, event_type)
        values (v_user, v_rev, v_convo.id, 'leave'),
               (p_target, v_rev, v_convo.id, 'leave');
    end if;
  end loop;
end $$;

create or replace function public.chapchap_unblock_actor(p_rkey text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception using message = 'CHAPCHAP_CHAT_NOT_AUTHORIZED'; end if;
  delete from public.chapchap_blocks where blocker_id = auth.uid() and rkey = p_rkey;
end $$;

create or replace function public.chapchap_register_push_token(
  p_token text,
  p_platform text,
  p_app_id text,
  p_service_did text,
  p_age_restricted boolean default false
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or not exists (
    select 1 from public.chapchap_profiles p where p.id = v_user
  ) then raise exception using message = 'CHAPCHAP_CHAT_NOT_AUTHORIZED'; end if;
  if p_token is null or char_length(p_token) not between 1 and 4096
     or p_platform is null or p_platform not in ('ios', 'android', 'web')
     or p_app_id is null or char_length(p_app_id) not between 1 and 255
     or p_service_did is null or p_service_did not like 'did:%' then
    raise exception using message = 'CHAPCHAP_CHAT_INVALID_REQUEST';
  end if;
  insert into public.chapchap_push_tokens (
    user_id, token, platform, app_id, service_did, age_restricted, updated_at
  ) values (
    v_user, p_token, p_platform, p_app_id, p_service_did,
    coalesce(p_age_restricted, false), clock_timestamp()
  ) on conflict (user_id, platform, app_id, token) do update set
    service_did = excluded.service_did,
    age_restricted = excluded.age_restricted,
    updated_at = excluded.updated_at;
end $$;

create or replace function public.chapchap_unregister_push_token(
  p_token text,
  p_platform text,
  p_app_id text,
  p_service_did text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception using message = 'CHAPCHAP_CHAT_NOT_AUTHORIZED'; end if;
  delete from public.chapchap_push_tokens
    where user_id = auth.uid()
      and token = p_token
      and platform = p_platform
      and app_id = p_app_id
      and service_did = p_service_did;
end $$;

-- The callable RPCs take their identity only from the verified Supabase JWT.
revoke all on function public.chapchap_chat_check_direct(uuid) from public, anon;
revoke all on function public.chapchap_chat_start_direct(uuid) from public, anon;
revoke all on function public.chapchap_chat_send_message(uuid, jsonb) from public, anon;
revoke all on function public.chapchap_chat_send_message_batch(jsonb) from public, anon;
revoke all on function public.chapchap_chat_update_read(uuid, uuid) from public, anon;
revoke all on function public.chapchap_chat_update_all_read(text) from public, anon;
revoke all on function public.chapchap_chat_accept_convo(uuid) from public, anon;
revoke all on function public.chapchap_chat_set_muted(uuid, boolean) from public, anon;
revoke all on function public.chapchap_chat_leave_convo(uuid) from public, anon;
revoke all on function public.chapchap_chat_delete_message_for_self(uuid, uuid) from public, anon;
revoke all on function public.chapchap_chat_set_reaction(uuid, uuid, text, boolean) from public, anon;
revoke all on function public.chapchap_chat_unread_counts() from public, anon;
revoke all on function public.chapchap_chat_put_declaration(text, text) from public, anon;
revoke all on function public.chapchap_chat_delete_declaration() from public, anon;
revoke all on function public.chapchap_block_actor(uuid, text, timestamptz) from public, anon;
revoke all on function public.chapchap_unblock_actor(text) from public, anon;
revoke all on function public.chapchap_register_push_token(text, text, text, text, boolean) from public, anon;
revoke all on function public.chapchap_unregister_push_token(text, text, text, text) from public, anon;

grant execute on function public.chapchap_chat_check_direct(uuid) to authenticated;
grant execute on function public.chapchap_chat_start_direct(uuid) to authenticated;
grant execute on function public.chapchap_chat_send_message(uuid, jsonb) to authenticated;
grant execute on function public.chapchap_chat_send_message_batch(jsonb) to authenticated;
grant execute on function public.chapchap_chat_update_read(uuid, uuid) to authenticated;
grant execute on function public.chapchap_chat_update_all_read(text) to authenticated;
grant execute on function public.chapchap_chat_accept_convo(uuid) to authenticated;
grant execute on function public.chapchap_chat_set_muted(uuid, boolean) to authenticated;
grant execute on function public.chapchap_chat_leave_convo(uuid) to authenticated;
grant execute on function public.chapchap_chat_delete_message_for_self(uuid, uuid) to authenticated;
grant execute on function public.chapchap_chat_set_reaction(uuid, uuid, text, boolean) to authenticated;
grant execute on function public.chapchap_chat_unread_counts() to authenticated;
grant execute on function public.chapchap_chat_put_declaration(text, text) to authenticated;
grant execute on function public.chapchap_chat_delete_declaration() to authenticated;
grant execute on function public.chapchap_block_actor(uuid, text, timestamptz) to authenticated;
grant execute on function public.chapchap_unblock_actor(text) to authenticated;
grant execute on function public.chapchap_register_push_token(text, text, text, text, boolean) to authenticated;
grant execute on function public.chapchap_unregister_push_token(text, text, text, text) to authenticated;
