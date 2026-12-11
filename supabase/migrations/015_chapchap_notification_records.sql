-- Store the notification record view needed by both the legacy and grouped
-- notification XRPCs. Older rows remain readable; the engine synthesizes a
-- valid response for them when these columns are null.
alter table public.chapchap_notifications
  add column if not exists notification_uri text,
  add column if not exists record jsonb,
  add column if not exists reason_subject text;

-- The existing insert policy still requires actor_id = auth.uid(). Grant only
-- the new columns used by the notification writer; the base insert grant lives
-- in 005_chapchap_notifications_writes.sql.
grant insert (notification_uri, record, reason_subject)
  on public.chapchap_notifications to authenticated;

create index if not exists chapchap_notifications_recipient_cursor_idx
  on public.chapchap_notifications (recipient_id, created_at desc, id desc);
