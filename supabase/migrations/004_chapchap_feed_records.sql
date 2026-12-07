-- ChapChap feed records, preferences and image blobs.
-- Extends the 001 schema so posts carry their full lexicon record and
-- preferences / uploaded images live in the same database.
create table public.chapchap_blobs (
  id uuid primary key default gen_random_uuid(),
  content_type text not null,
  size integer not null check (size >= 0),
  path text not null unique,
  bytes bytea not null,
  created_at timestamptz not null default now()
);

alter table public.chapchap_blobs enable row level security;
create policy blob_read on public.chapchap_blobs for select to authenticated;
create policy blob_insert on public.chapchap_blobs for insert to authenticated;

revoke all on public.chapchap_blobs from public, anon, authenticated;
grant select on public.chapchap_blobs to authenticated;
grant insert (content_type, size, path, bytes) on public.chapchap_blobs to authenticated;

-- Store the full app.bsky.feed.post record so responses match the lexicon.
alter table public.chapchap_posts add column if not exists record jsonb;
alter table public.chapchap_posts add column if not exists text text;

-- Private preferences attached to the account (getPreferences / putPreferences).
create table public.chapchap_preferences (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.chapchap_profiles(id) on delete cascade,
  key text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  unique (profile_id, key)
);

alter table public.chapchap_preferences enable row level security;
create policy prefs_read on public.chapchap_preferences
  for select to authenticated using (profile_id = auth.uid());
create policy prefs_upsert on public.chapchap_preferences
  for all to authenticated using (profile_id = auth.uid())
  with check (profile_id = auth.uid());

revoke all on public.chapchap_preferences from public, anon, authenticated;
grant all on public.chapchap_preferences to authenticated;
grant update (record, text) on public.chapchap_posts to authenticated;
