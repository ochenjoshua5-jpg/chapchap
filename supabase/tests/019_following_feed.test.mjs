// Following RPC is viewer-scoped, includes the viewer, and pages deterministically.
import assert from 'node:assert/strict'
import {readdir, readFile} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()
await db.exec(`
  create role anon; create role authenticated; create schema auth;
  create table auth.users(
    id uuid primary key, email text, raw_user_meta_data jsonb not null default '{}'::jsonb,
    email_confirmed_at timestamptz, created_at timestamptz not null default now()
  );
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid
  $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
`)
for (const file of (await readdir('supabase/migrations'))
  .filter(f => f.endsWith('.sql'))
  .sort()) {
  await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'))
}
const school = (
  await db.query('select id from public.chapchap_schools limit 1')
).rows[0].id
const viewer = 'b1000000-0000-4000-8000-000000000001'
const followed = 'b1000000-0000-4000-8000-000000000002'
const stranger = 'b1000000-0000-4000-8000-000000000003'
for (const id of [viewer, followed, stranger]) {
  await db.query('insert into auth.users(id) values ($1)', [id])
}
for (const [id, handle] of [
  [viewer, 'following-viewer'],
  [followed, 'following-author'],
  [stranger, 'following-stranger'],
]) {
  await db.query(
    "insert into public.chapchap_profiles(id,school_id,handle,role) values ($1,$2,$3,'student')",
    [id, school, handle],
  )
}
await db.query(
  'insert into public.chapchap_follows(follower_id,followed_id) values ($1,$2)',
  [viewer, followed],
)
const ids = [
  'b2000000-0000-4000-8000-000000000001',
  'b2000000-0000-4000-8000-000000000002',
  'b2000000-0000-4000-8000-000000000003',
  'b2000000-0000-4000-8000-000000000004',
]
const posts = [
  [ids[0], viewer, '2026-01-04T00:00:00Z'],
  [ids[1], followed, '2026-01-03T00:00:00Z'],
  [ids[2], stranger, '2026-01-02T00:00:00Z'],
  [ids[3], viewer, '2026-01-01T00:00:00Z'],
]
for (const [id, author, createdAt] of posts) {
  await db.query(
    'insert into public.chapchap_posts(id,author_id,body,created_at,reply_to_id) values ($1,$2,$3,$4,$5)',
    [id, author, id, createdAt, author === followed ? ids[0] : null],
  )
}
await db.query("select set_config('request.jwt.claim.sub', $1, false)", [
  viewer,
])
await db.exec('set role authenticated')
try {
  const first = await db.query(
    'select id,created_at,reply_to_id from public.chapchap_following_posts(2,null,null)',
  )
  assert.deepEqual(
    first.rows.map(row => row.id),
    [ids[0], ids[1]],
  )
  assert.equal(first.rows[1].reply_to_id, ids[0])
  const next = await db.query(
    'select id,created_at from public.chapchap_following_posts(2,$1,$2)',
    [first.rows.at(-1).created_at, first.rows.at(-1).id],
  )
  assert.deepEqual(
    next.rows.map(row => row.id),
    [ids[3]],
  )
  assert.equal(
    [...first.rows, ...next.rows].some(row => row.id === ids[2]),
    false,
  )
} finally {
  await db.exec('reset role')
}
console.log(
  'PASS: Following includes self and followed authors only, with stable cursor pagination',
)
await db.close()
