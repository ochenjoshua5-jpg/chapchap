-- ChapChap notification writes.
-- Allow an authenticated actor to record notifications they trigger (like,
-- reply, repost, follow). The recipient is the notified account; the actor is
-- the current session holder, enforced by the RLS with-check.
create policy insert_notifications on public.chapchap_notifications
  for insert to authenticated
  with check (actor_id = auth.uid());

grant insert (recipient_id, actor_id, post_id, kind, created_at) on public.chapchap_notifications to authenticated;
