// Core-loop schema tests: the writes the ChapChap engine actually performs.
//
// Set PGLITE_MODULE to the PGlite module entry point if installed outside this
// repo. Run through `node scripts/supabase-verify.mjs`, which applies every
// migration in order and then runs each file in this directory.
//
// What this proves, and why each assertion exists:
//   1. the engine's *full* post payload (id, text, record, created_at) is
//      accepted by the column grants - before migration 013 it was denied, so
//      every post failed;
//   2. counters are trigger-owned and still not client-writable;
//   3. a profile can carry display_name, description and avatar_path - the three
//      fields the Edit profile screen writes;
//   4. an uploaded blob is readable by another student in the same network, so
//      avatars and post images are not uploader-only.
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
  grant usage on schema auth to authenticated;
  grant execute on function auth.uid() to authenticated;
`)

// Every migration, in order - the same chain the project runs. 013 is the
// round-27 change under test; the rest are what it builds on.
const migrations = (await readdir('supabase/migrations'))
  .filter(file => file.endsWith('.sql'))
  .sort()
for (const file of migrations) {
  await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'))
}

const alice = '11111111-1111-4111-8111-111111111111'
const bob = '22222222-2222-4222-8222-222222222222'
await db.query('insert into auth.users(id) values ($1), ($2)', [alice, bob])
const school = (
  await db.query('select id, network_id from public.chapchap_schools limit 1')
).rows[0]
await db.query(
  "insert into public.chapchap_profiles (id,school_id,handle) values ($1,$3,'alice.naalyass.ug'),($2,$3,'bob.naalyass.ug')",
  [alice, bob, school.id],
)

const asUser = async (id, sql, params) => {
  await db.exec(
    `set role authenticated; select set_config('request.jwt.claim.sub','${id}',false);`,
  )
  return await db.query(sql, params)
}

// 1. The engine's post payload, column for column.
const postId = 'c0ffee00-0000-4000-8000-000000000001'
await asUser(
  alice,
  `insert into public.chapchap_posts
     (id, author_id, body, text, record, feed_topic, root_id, reply_to_id, created_at)
   values ($1, $2, 'First post', 'First post',
     '{"$type":"app.bsky.feed.post","text":"First post"}'::jsonb,
     'general', null, null, now())`,
  [postId, alice],
)
const stored = (
  await asUser(
    alice,
    'select text, record from public.chapchap_posts where id=$1',
    [postId],
  )
).rows[0]
assert.equal(stored.text, 'First post')
assert.equal(stored.record.$type, 'app.bsky.feed.post')

// 2. Counters stay trigger-owned: a like from another student updates the row,
//    and the client still may not write the counter.
await asUser(
  bob,
  'insert into public.chapchap_post_likes(actor_id,post_id) values ($1,$2)',
  [bob, postId],
)
let counts = (
  await asUser(
    alice,
    'select like_count from public.chapchap_posts where id=$1',
    [postId],
  )
).rows[0]
assert.equal(counts.like_count, 1)
await assert.rejects(
  asUser(alice, 'update public.chapchap_posts set like_count=99 where id=$1', [
    postId,
  ]),
  /permission denied/,
)

// 3. Profile edit: display name, bio and avatar path.
await asUser(
  alice,
  `update public.chapchap_profiles
     set display_name = 'Alice A', description = 'S.6 at Naalya',
         avatar_path = '11111111-1111-4111-8111-111111111111/' || repeat('a', 64) || '.png'
   where id = $1`,
  [alice],
)
const profile = (
  await asUser(
    alice,
    'select display_name, description, avatar_path from public.chapchap_profiles where id=$1',
    [alice],
  )
).rows[0]
assert.equal(profile.display_name, 'Alice A')
assert.equal(profile.description, 'S.6 at Naalya')
assert.ok(profile.avatar_path.endsWith('.png'))

// 4. An uploaded blob is readable by a classmate, not just its uploader.
const blobPath = `${alice}/${'a'.repeat(64)}.png`
await asUser(
  alice,
  `insert into public.chapchap_blobs (owner_id, path, content_type, size, bytes)
   values ($1, $2, 'image/png', 4, '\\x89504e47'::bytea)`,
  [alice, blobPath],
)
const seenByBob = await asUser(
  bob,
  'select path, content_type from public.chapchap_blobs where path=$1',
  [blobPath],
)
assert.equal(seenByBob.rows.length, 1, 'a classmate must see the avatar blob')
assert.equal(seenByBob.rows[0].content_type, 'image/png')

await db.close()
console.log(
  'PASS: engine post payload, trigger counters, profile fields and network blob reads',
)
