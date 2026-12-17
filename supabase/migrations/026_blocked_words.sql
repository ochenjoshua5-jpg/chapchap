-- School-wide publishing guard. The table is intentionally inaccessible to
-- client roles; trusted administrators maintain the dictionary out of band.
create table public.chapchap_blocked_words (
  word text primary key check (word = lower(btrim(word)) and length(word) > 0),
  created_at timestamptz not null default now()
);

alter table public.chapchap_blocked_words enable row level security;
revoke all on public.chapchap_blocked_words from public, anon, authenticated;

create or replace function public.chapchap_reject_blocked_words()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  text_to_check text;
  blocked_word text;
  escaped_word text;
  char_index integer;
begin
  if tg_table_name = 'chapchap_posts' then
    if tg_op = 'UPDATE' and new.body is not distinct from old.body then
      return new;
    end if;
    text_to_check := new.body;
  elsif tg_table_name = 'chapchap_profiles' then
    if tg_op = 'UPDATE'
       and new.display_name is not distinct from old.display_name
       and new.description is not distinct from old.description then
      return new;
    end if;
    text_to_check := concat_ws(' ', new.display_name, new.description);
  else
    return new;
  end if;

  for blocked_word in
    select word from public.chapchap_blocked_words
  loop
    escaped_word := '';
    for char_index in 1..char_length(blocked_word) loop
      if strpos('.^$|()[]{}*+?' || chr(92), substr(blocked_word, char_index, 1)) > 0 then
        escaped_word := escaped_word || chr(92);
      end if;
      escaped_word := escaped_word || substr(blocked_word, char_index, 1);
    end loop;

    if text_to_check ~* ('(^|[^[:alnum:]_])' || escaped_word || '($|[^[:alnum:]_])') then
      raise exception 'Please remove offensive language';
    end if;
  end loop;
  return new;
end;
$$;

revoke all on function public.chapchap_reject_blocked_words() from public;

create trigger chapchap_posts_blocked_words
before insert or update of body on public.chapchap_posts
for each row execute function public.chapchap_reject_blocked_words();

create trigger chapchap_profiles_blocked_words
before insert or update of display_name, description on public.chapchap_profiles
for each row execute function public.chapchap_reject_blocked_words();
