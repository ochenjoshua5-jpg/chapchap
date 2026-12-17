-- Small English starter set. This is deliberately seed data, not a schema
-- migration, so schools can maintain an appropriate local-language list.
insert into public.chapchap_blocked_words (word) values
  ('fuck'),
  ('shit'),
  ('bitch'),
  ('asshole'),
  ('bastard')
on conflict (word) do nothing;
