// Database-level profanity guard coverage using disposable PGlite.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()
const user = '11111111-1111-4111-8111-111111111111'

try {
  await db.exec(`
    create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid
    $$;
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid() to authenticated;
  `)
  await db.exec(await readFile('supabase/migrations/001_chapchap.sql', 'utf8'))
  // The profile bio column is added by migration 013 in the full migration chain.
  await db.exec(
    "alter table public.chapchap_profiles add column description text not null default ''",
  )
  await db.exec(
    await readFile('supabase/migrations/026_blocked_words.sql', 'utf8'),
  )
  await db.exec(await readFile('supabase/seed/blocked_words.sql', 'utf8'))

  await db.query('insert into auth.users(id) values ($1)', [user])
  const school = (
    await db.query('select id from public.chapchap_schools limit 1')
  ).rows[0].id
  await db.query(
    'insert into public.chapchap_profiles(id,school_id,handle) values ($1,$2,$3)',
    [user, school, 'pupil.test'],
  )
  const secondUser = '22222222-2222-4222-8222-222222222222'
  await db.query('insert into auth.users(id) values ($1)', [secondUser])
  await assert.rejects(
    db.query(
      "insert into public.chapchap_profiles(id,school_id,handle,display_name) values ($1,$2,'blocked.test','shit')",
      [secondUser, school],
    ),
    /Please remove offensive language/,
  )

  await assert.rejects(
    db.query(
      "insert into public.chapchap_posts(author_id,body) values ($1,'A SHIT example')",
      [user],
    ),
    /Please remove offensive language/,
  )
  const cleanPost = (
    await db.query(
      "insert into public.chapchap_posts(author_id,body) values ($1,'classroom') returning id",
      [user],
    )
  ).rows[0].id
  await assert.rejects(
    db.query(
      "update public.chapchap_posts set body='a bitch post' where id=$1",
      [cleanPost],
    ),
    /Please remove offensive language/,
  )
  await db.query(
    "update public.chapchap_posts set body='a classroom update' where id=$1",
    [cleanPost],
  )
  // Matching is whole-word: this contains the blocked spelling but is not the
  // blocked word itself.
  await db.query(
    "insert into public.chapchap_posts(author_id,body) values ($1,'shitposting is a substring')",
    [user],
  )
  // An UPDATE that does not change the text is not rechecked, even if the
  // trusted dictionary was extended after the post/profile was originally saved.
  await db.query(
    "update public.chapchap_profiles set description='classroom note' where id=$1",
    [user],
  )
  await db.query(
    "insert into public.chapchap_blocked_words(word) values ('classroom')",
  )
  await db.query('update public.chapchap_posts set body=body where id=$1', [
    cleanPost,
  ])
  await db.query(
    'update public.chapchap_profiles set description=description where id=$1',
    [user],
  )

  await assert.rejects(
    db.query(
      "update public.chapchap_profiles set description='shit this' where id=$1",
      [user],
    ),
    /Please remove offensive language/,
  )
  await db.query(
    "update public.chapchap_profiles set description='a class update' where id=$1",
    [user],
  )

  // Regex metacharacters are treated as literal dictionary content.
  await db.query(
    "insert into public.chapchap_blocked_words(word) values ('bad.word')",
  )
  await db.query(
    "insert into public.chapchap_posts(author_id,body) values ($1,'badXword is a harmless substring')",
    [user],
  )
  await assert.rejects(
    db.query(
      "insert into public.chapchap_posts(author_id,body) values ($1,'a bad.word here')",
      [user],
    ),
    /Please remove offensive language/,
  )

  await db.exec(
    `set role authenticated; select set_config('request.jwt.claim.sub','${user}',false);`,
  )
  await assert.rejects(
    db.query('select * from public.chapchap_blocked_words'),
    /permission denied/,
  )
  console.log(
    'PASS: blocked insert/update, whole-word matching, regex escaping, and protected dictionary',
  )
} finally {
  await db.close()
}
