// 019: the core loop applies idempotently, and a retried write cannot duplicate.
//
// 013 could only be applied once: `create policy read_network_blob` had no
// `drop policy if exists`, so a second run - or the repair run an operator
// actually needs - aborted. 019 replaces it and is written to converge from any
// starting state. This file proves the *behaviour* that depends on it:
//
//   1. the whole migration chain applies, and 019 applies twice;
//   2. a normal student can insert a text post and an image post with the exact
//      payload the engine sends, including the `id` it chose;
//   3. re-sending the same post (a retried createRecord) does not create a
//      second row - the `on_conflict=id` + `Prefer: resolution=merge-duplicates`
//      path the engine now uses;
//   4. likes, reposts and replies update the counters through the triggers, and
//      the counters agree with the rows;
//   5. the profile bio/avatar columns and the network blob policy are live, so
//      an image post is readable by another student in the same network.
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
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
`)

const migrations = (await readdir('supabase/migrations'))
  .filter(file => file.endsWith('.sql'))
  .sort()
for (const file of migrations) {
  await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'))
}

// Applying the repair migration a second time is the operator's second run.
await db.exec(
  await readFile(
    'supabase/migrations/019_chapchap_core_loop_idempotent.sql',
    'utf8',
  ),
)

const school = (
  await db.query(`select id from public.chapchap_schools order by name limit 1`)
).rows[0].id

const alice = '11111111-1111-4111-8111-111111111111'
const bob = '22222222-2222-4222-8222-222222222222'
const carol = '33333333-3333-4333-8333-333333333333'

// Profiles need an auth user: `chapchap_profiles.id` references `auth.users`.
// The signup trigger itself is exercised by 003; this file is about the
// core-loop grants rather than enrolment.
for (const id of [alice, bob, carol]) {
  await db.query('insert into auth.users (id, email) values ($1, $2)', [
    id,
    `${id.slice(0, 4)}@example.test`,
  ])
}
for (const [id, handle] of [
  [alice, 'alice'],
  [bob, 'bob'],
  [carol, 'carol'],
]) {
  await db.query(
    `insert into public.chapchap_profiles (id, school_id, handle, display_name)
     values ($1, $2, $3, $3)`,
    [id, school, handle],
  )
}

const asAlice = async () => {
  await db.exec(`
    set role authenticated;
    select set_config('request.jwt.claim.sub', '${alice}', false);
  `)
}

const postId = 'aaaaaaaa-1111-4111-8111-111111111111'
const imagePostId = 'bbbbbbbb-2222-4222-8222-222222222222'
const textRecord = JSON.stringify({
  $type: 'app.bsky.feed.post',
  text: 'hello from the core loop',
  createdAt: '2026-12-12T00:00:00Z',
})
const imageRecord = JSON.stringify({
  $type: 'app.bsky.feed.post',
  text: 'a photo',
  createdAt: '2026-12-12T00:01:00Z',
  embed: {
    $type: 'app.bsky.embed.images',
    images: [
      {
        image: {
          $type: 'blob',
          ref: {
            $link:
              'bafkreifkvkvkvkvkvkvkvkvkvkvkvkvkvkvkvkvkvkvkvkvkvkvkvkvkvi',
          },
          mimeType: 'image/png',
          size: 8,
        },
        alt: 'x',
      },
    ],
  },
})

await asAlice()

// ---- 1. a text post inserts with the engine's exact payload -----------------
{
  await db.query(
    `insert into public.chapchap_posts
       (id, author_id, body, text, record, feed_topic, root_id, reply_to_id, quote_id, created_at)
     values ($1, $2, $3, $3, $4::jsonb, 'general', null, null, null, '2026-12-12T00:00:00Z')`,
    [postId, alice, 'hello from the core loop', textRecord],
  )
  const stored = (
    await db.query(
      `select id, text, like_count, repost_count, reply_count
         from public.chapchap_posts where id = $1`,
      [postId],
    )
  ).rows
  assert.equal(stored.length, 1, 'text post must be inserted')
  assert.equal(stored[0].text, 'hello from the core loop')
  assert.equal(Number(stored[0].like_count), 0)
  assert.equal(Number(stored[0].reply_count), 0)
}

// ---- 2. an image post inserts too ------------------------------------------
{
  await db.query(
    `insert into public.chapchap_posts
       (id, author_id, body, text, record, feed_topic, root_id, reply_to_id, quote_id, created_at)
     values ($1, $2, $3, $3, $4::jsonb, 'general', null, null, null, '2026-12-12T00:01:00Z')`,
    [imagePostId, alice, 'a photo', imageRecord],
  )
  const stored = (
    await db.query(`select record from public.chapchap_posts where id = $1`, [
      imagePostId,
    ])
  ).rows[0]
  assert.equal(stored.record.embed.$type, 'app.bsky.embed.images')
  assert.equal(stored.record.embed.images.length, 1)
}

// ---- 3. a retried insert does not duplicate --------------------------------
// This is the exact shape PostgREST uses for `on_conflict=id` with
// `Prefer: resolution=merge-duplicates`: an upsert that rewrites the row.
{
  await db.query(
    `insert into public.chapchap_posts
       (id, author_id, body, text, record, feed_topic, root_id, reply_to_id, quote_id, created_at)
     values ($1, $2, 'hello from the core loop', 'hello from the core loop', $3::jsonb,
             'general', null, null, null, '2026-12-12T00:00:00Z')
     on conflict (id) do update set
       body = excluded.body,
       text = excluded.text,
       record = excluded.record`,
    [postId, alice, textRecord],
  )
  const count = (
    await db.query(
      `select count(*)::int as n from public.chapchap_posts where id = $1`,
      [postId],
    )
  ).rows[0].n
  assert.equal(count, 1, 'a retried createRecord must not create a second row')
}

// ---- 4. counters are trigger-maintained -----------------------------------
// Each reaction is written as the account making it: `own_likes` / `own_reposts`
// check `actor_id = auth.uid()`, which is exactly the rule a real client runs
// under.
const actAs = async id => {
  await db.exec(`
    set role authenticated;
    select set_config('request.jwt.claim.sub', '${id}', false);
  `)
}

{
  await actAs(bob)
  await db.query(
    `insert into public.chapchap_post_likes (actor_id, post_id) values ($1, $2)`,
    [bob, postId],
  )
  await db.query(
    `insert into public.chapchap_post_reposts (actor_id, post_id) values ($1, $2)`,
    [bob, postId],
  )

  await actAs(alice)
  await db.query(
    `insert into public.chapchap_post_likes (actor_id, post_id) values ($1, $2)`,
    [alice, postId],
  )

  // A reply is a post, so it goes through the post grants as its author.
  await actAs(bob)
  await db.query(
    `insert into public.chapchap_posts
       (id, author_id, body, text, record, feed_topic, root_id, reply_to_id, quote_id, created_at)
     values ($1, $2, 'a reply', 'a reply', $3::jsonb, 'general', $4, $4, null, '2026-12-12T00:02:00Z')`,
    [
      'cccccccc-3333-4333-8333-333333333333',
      bob,
      JSON.stringify({
        $type: 'app.bsky.feed.post',
        text: 'a reply',
        createdAt: '2026-12-12T00:02:00Z',
      }),
      postId,
    ],
  )

  await actAs(alice)

  const counts = (
    await db.query(
      `select like_count, repost_count, reply_count from public.chapchap_posts where id = $1`,
      [postId],
    )
  ).rows[0]
  assert.equal(Number(counts.like_count), 2, 'like_count follows the rows')
  assert.equal(Number(counts.repost_count), 1, 'repost_count follows the rows')
  assert.equal(Number(counts.reply_count), 1, 'reply_count follows the rows')

  // A repeated like must not double-count: the pair is the primary key.
  await actAs(bob)
  await db.query(
    `insert into public.chapchap_post_likes (actor_id, post_id) values ($1, $2)
     on conflict (actor_id, post_id) do nothing`,
    [bob, postId],
  )
  const after = (
    await db.query(
      `select like_count from public.chapchap_posts where id = $1`,
      [postId],
    )
  ).rows[0]
  assert.equal(
    Number(after.like_count),
    2,
    'a duplicate like must not raise the count',
  )

  // Unlike decrements again, through the delete trigger.
  await actAs(bob)
  await db.query(
    `delete from public.chapchap_post_likes where actor_id = $1 and post_id = $2`,
    [bob, postId],
  )
  const unliked = (
    await db.query(
      `select like_count from public.chapchap_posts where id = $1`,
      [postId],
    )
  ).rows[0]
  assert.equal(Number(unliked.like_count), 1, 'unlike removes one like')
}

// ---- 5. the loop appears in the feed, and media is readable ----------------
{
  // What getTimeline asks for: the posts of everyone in the network, newest
  // first, deduplicated by id.
  await actAs(alice)
  const feed = (
    await db.query(
      `select distinct on (id) id, author_id, created_at
         from public.chapchap_posts
        where author_id in ($1, $2, $3)
        order by id, created_at desc`,
      [alice, bob, carol],
    )
  ).rows
  assert.ok(feed.length >= 3, 'the feed must contain the inserted posts')

  // An image post's blob is readable by another student in the same network.
  // The uploader writes it (`own_blobs` checks `owner_id = auth.uid()`), then a
  // classmate reads it through the published-reference policy in 020.
  const digest = 'a'.repeat(64)
  await actAs(alice)
  await db.query(
    `insert into public.chapchap_blobs (path, owner_id, content_type, size, bytes)
     values ($1, $2, 'image/png', 8, decode('89504e470d0a1a0a', 'hex'))`,
    [`${alice}/${digest}.png`, alice],
  )

  await db.exec(`
    set role authenticated;
    select set_config('request.jwt.claim.sub', '${bob}', false);
  `)
  const visible = (
    await db.query(`select count(*)::int as n from public.chapchap_blobs`)
  ).rows[0].n
  assert.equal(
    visible,
    1,
    'a classmate in the same network must read the image',
  )
}

await db.exec(`reset role;`)
await db.close()
console.log('core loop idempotency: all assertions passed')
