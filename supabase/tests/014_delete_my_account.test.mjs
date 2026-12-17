// Account-deletion isolation: the RPC can only delete the caller and cascades
// profile-owned rows without touching another student's data.
import assert from 'node:assert/strict'
import {readdir, readFile} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()
await db.exec(`
  create role anon; create role authenticated; create schema auth;
  create table auth.users(
    id uuid primary key,
    email text,
    raw_user_meta_data jsonb not null default '{}'::jsonb,
    email_confirmed_at timestamptz,
    created_at timestamptz not null default now()
  );
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid
  $$;
  create function auth.jwt() returns jsonb language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claims', true),''),'{}')::jsonb
  $$;
  grant usage on schema auth to authenticated;
  grant execute on function auth.uid() to authenticated;
  grant execute on function auth.jwt() to authenticated;
`)
for (const file of (await readdir('supabase/migrations'))
  .filter(f => f.endsWith('.sql'))
  .sort()) {
  await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'))
}

const userA = '11111111-1111-4111-8111-111111111111'
const userB = '22222222-2222-4222-8222-222222222222'
await db.query('insert into auth.users(id) values ($1), ($2)', [userA, userB])
const school = (
  await db.query('select id from public.chapchap_schools limit 1')
).rows[0]
await db.query(
  `insert into public.chapchap_profiles(id, school_id, handle)
   values ($1, $3, 'alice.naalyass.ug'), ($2, $3, 'bob.naalyass.ug')`,
  [userA, userB, school.id],
)
await db.query(
  `insert into public.chapchap_posts(id, author_id, body, text, record, feed_topic)
   values
     ('aaaaaaaa-0000-4000-8000-000000000001', $1, 'A post', 'A post', '{"text":"A post"}', 'general'),
     ('bbbbbbbb-0000-4000-8000-000000000002', $2, 'B post', 'B post', '{"text":"B post"}', 'general')`,
  [userA, userB],
)

await db.exec(`
  select set_config('request.jwt.claim.sub', '${userA}', false);
  select set_config('request.jwt.claims', '{"sub":"${userA}","is_anonymous":true}', false);
`)
await assert.rejects(
  db.query('select public.chapchap_delete_my_account()'),
  /Guest accounts cannot be deleted/,
)
await db.exec(`
  set role authenticated;
  select set_config('request.jwt.claim.sub', '${userA}', false);
  select set_config('request.jwt.claims', '{"sub":"${userA}","is_anonymous":false}', false);
  select public.chapchap_delete_my_account();
  reset role;
`)
const profiles = (
  await db.query('select id from public.chapchap_profiles order by id')
).rows
const posts = (
  await db.query('select author_id, text from public.chapchap_posts')
).rows
const authUsers = (await db.query('select id from auth.users')).rows
assert.deepEqual(profiles, [{id: userB}])
assert.deepEqual(posts, [{author_id: userB, text: 'B post'}])
assert.deepEqual(authUsers, [{id: userB}])
await db.close()
console.log('PASS: deleting user A removes only A and preserves user B data')
