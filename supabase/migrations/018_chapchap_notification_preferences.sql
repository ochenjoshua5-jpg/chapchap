-- Notification preferences, one row per account.
--
-- The engine answers app.bsky.notification.getPreferences/putPreferencesV2 and
-- chat.bsky.notification.getPreferences/putPreferences from this table. Upstream
-- keeps the app preferences on the appview and the chat preferences on the chat
-- service; there is no appview here, so both live beside the account they
-- belong to.
--
-- The row is keyed on profile_id rather than a raw auth user id: these are
-- account settings, every read and write goes through an enrolled profile, and
-- the existing RLS idiom in this schema (profile_id = auth.uid()) then applies
-- unchanged. Guests have no profile row, so RLS denies them; the engine answers
-- them with lexicon-valid defaults instead of querying, which is what makes
-- their preferences read-only.
--
-- Both shapes are stored whole:
--   app_preferences  -> app.bsky.notification.defs#preferences
--   chat_preferences -> chat.bsky.notification.defs#preferences
-- Keeping them as jsonb means a new preference is a client change, not a
-- migration. The engine merges on write, so a partial update (which is exactly
-- what putPreferencesV2 accepts) never clears fields it did not send.

create table public.chapchap_notification_preferences (
  profile_id uuid primary key references public.chapchap_profiles(id) on delete cascade,
  app_preferences jsonb not null default '{}'::jsonb
    check (jsonb_typeof(app_preferences) = 'object'),
  chat_preferences jsonb not null default '{}'::jsonb
    check (jsonb_typeof(chat_preferences) = 'object'),
  updated_at timestamptz not null default now()
);

alter table public.chapchap_notification_preferences enable row level security;

-- A profile can only ever see and change its own row. "for all" covers the
-- select, insert and update the engine needs; "using" restricts which existing
-- rows are visible or mutable and "with check" restricts what a write may leave
-- behind.
create policy notification_prefs_own on public.chapchap_notification_preferences
  for all to authenticated
  using (profile_id = auth.uid())
  with check (profile_id = auth.uid());

revoke all on public.chapchap_notification_preferences from public, anon, authenticated;
grant all on public.chapchap_notification_preferences to authenticated;

comment on table public.chapchap_notification_preferences is
  'Per-account notification preferences served by the ChapChap engine. Guests have no row and receive defaults from the engine.';
