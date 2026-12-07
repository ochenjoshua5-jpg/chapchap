-- Keep counters atomic and authoritative. Clients have no permission to write
-- these columns directly; the trigger also works when another member reacts.
create function public.chapchap_adjust_reaction_count() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target uuid; delta integer;
begin
  target := case when tg_op = 'INSERT' then new.post_id else old.post_id end;
  delta := case when tg_op = 'INSERT' then 1 else -1 end;
  if tg_table_name = 'chapchap_post_likes' then
    update public.chapchap_posts set like_count = like_count + delta where id = target;
  elsif tg_table_name = 'chapchap_post_reposts' then
    update public.chapchap_posts set repost_count = repost_count + delta where id = target;
  end if;
  return null;
end $$;
revoke all on function public.chapchap_adjust_reaction_count() from public;
create trigger chapchap_like_count after insert or delete on public.chapchap_post_likes
  for each row execute function public.chapchap_adjust_reaction_count();
create trigger chapchap_repost_count after insert or delete on public.chapchap_post_reposts
  for each row execute function public.chapchap_adjust_reaction_count();

create function public.chapchap_adjust_reply_count() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' and old.reply_to_id is not null then
    update public.chapchap_posts set reply_count = reply_count - 1 where id = old.reply_to_id;
  end if;
  if tg_op <> 'DELETE' and new.reply_to_id is not null then
    update public.chapchap_posts set reply_count = reply_count + 1 where id = new.reply_to_id;
  end if;
  return null;
end $$;
revoke all on function public.chapchap_adjust_reply_count() from public;
create trigger chapchap_reply_count after insert or delete or update of reply_to_id on public.chapchap_posts
  for each row execute function public.chapchap_adjust_reply_count();
