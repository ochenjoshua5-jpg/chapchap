// Set PGLITE_MODULE to the PGlite module entry point if installed outside this repo.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()
await db.exec(`
  create role anon; create role authenticated; create schema auth;
  create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid
  $$;
  grant usage on schema auth to authenticated;
  grant execute on function auth.uid() to authenticated;
`)
for (const file of ['001_chapchap.sql', '002_chapchap_post_counters.sql']) {
  await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'))
}
const alice = '11111111-1111-4111-8111-111111111111'
const bob = '22222222-2222-4222-8222-222222222222'
await db.query('insert into auth.users(id) values ($1), ($2)', [alice, bob])
const school = (
  await db.query('select id from public.chapchap_schools limit 1')
).rows[0].id
await db.query(
  "insert into public.chapchap_profiles (id,school_id,handle) values ($1,$3,'alice.naalyass.ug'),($2,$3,'bob.naalyass.ug')",
  [alice, bob, school],
)
await db.exec(
  `set role authenticated; select set_config('request.jwt.claim.sub','${alice}',false);`,
)
const post = (
  await db.query(
    "insert into public.chapchap_posts (author_id,body) values ($1,'Hello') returning id",
    [alice],
  )
).rows[0].id
await db.exec(`select set_config('request.jwt.claim.sub','${bob}',false);`)
await db.query(
  'insert into public.chapchap_post_likes(actor_id,post_id) values ($1,$2)',
  [bob, post],
)
await db.query(
  'insert into public.chapchap_post_reposts(actor_id,post_id) values ($1,$2)',
  [bob, post],
)
const reply = (
  await db.query(
    "insert into public.chapchap_posts(author_id,body,reply_to_id) values ($1,'Reply',$2) returning id",
    [bob, post],
  )
).rows[0].id
let counts = (
  await db.query(
    'select like_count,repost_count,reply_count from public.chapchap_posts where id=$1',
    [post],
  )
).rows[0]
assert.deepEqual(counts, {like_count: 1, repost_count: 1, reply_count: 1})
await assert.rejects(
  db.query('update public.chapchap_posts set like_count=99 where id=$1', [
    post,
  ]),
  /permission denied/,
)
await db.query(
  'delete from public.chapchap_post_likes where actor_id=$1 and post_id=$2',
  [bob, post],
)
await db.query(
  'delete from public.chapchap_post_reposts where actor_id=$1 and post_id=$2',
  [bob, post],
)
await db.query('delete from public.chapchap_posts where id=$1', [reply])
counts = (
  await db.query(
    'select like_count,repost_count,reply_count from public.chapchap_posts where id=$1',
    [post],
  )
).rows[0]
assert.deepEqual(counts, {like_count: 0, repost_count: 0, reply_count: 0})
await db.close()
console.log(
  'PASS: reactions and replies update counters without client counter writes',
)
