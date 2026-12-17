// Owner-only blob deletion and reference-aware cleanup.
import assert from 'node:assert/strict'
import {readdir, readFile} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()
const ownerId = 'b1000000-0000-4000-8000-000000000001'
const otherId = 'b1000000-0000-4000-8000-000000000002'
const schoolId = 'b2000000-0000-4000-8000-000000000001'
const digestA = 'a'.repeat(64)
const digestB = 'b'.repeat(64)
const pathA = `${ownerId}/${digestA}.png`
const pathB = `${ownerId}/${digestB}.png`

await db.exec(`
  create role anon; create role authenticated; create schema auth;
  create table auth.users(
    id uuid primary key, email text,
    raw_user_meta_data jsonb not null default '{}'::jsonb,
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

const rows = async (sql, params = []) => (await db.query(sql, params)).rows
const asUser = async (id, action) => {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id])
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({sub: id, role: 'authenticated'}),
  ])
  await db.exec('set role authenticated')
  try {
    return await action()
  } finally {
    await db.exec('reset role')
  }
}

await db.query('insert into public.chapchap_networks(id,name) values ($1,$2)', [
  'b0000000-0000-4000-8000-000000000001',
  'Blob cleanup fixture network',
])
await db.query(
  `insert into public.chapchap_schools(id,network_id,name,handle_suffix)
   values ($1,$2,'Blob cleanup fixture school','.blob-fixture.test')`,
  [schoolId, 'b0000000-0000-4000-8000-000000000001'],
)
await db.query('insert into auth.users(id) values ($1),($2)', [
  ownerId,
  otherId,
])
await db.query(
  `insert into public.chapchap_profiles(id,school_id,handle)
   values ($1,$3,'blob-owner.fixture.test'),($2,$3,'blob-other.fixture.test')`,
  [ownerId, otherId, schoolId],
)
await db.query(
  `insert into public.chapchap_blobs(owner_id,content_type,size,path,bytes)
   values ($1,'image/png',1,$2,decode('01','hex')),($3,'image/png',1,$4,decode('02','hex'))`,
  [ownerId, pathA, otherId, `${otherId}/${digestB}.png`],
)
const rawCid = (
  await rows('select public.chapchap_blob_raw_cid($1) as cid', [digestA])
)[0].cid
const record = {
  $type: 'app.bsky.embed.images',
  embed: {
    $type: 'app.bsky.embed.images',
    images: [{image: {$type: 'blob', ref: {$link: rawCid}}}],
  },
}
await db.query(
  `update public.chapchap_profiles set avatar_path=$1,banner_path=$1 where id=$2`,
  [pathA, ownerId],
)
await db.query(
  `insert into public.chapchap_posts(id,author_id,body,record)
   values ($1,$2,'first reference',$3::jsonb),($4,$2,'last reference',$5::jsonb)`,
  [
    'b3000000-0000-4000-8000-000000000001',
    ownerId,
    JSON.stringify(record),
    'b3000000-0000-4000-8000-000000000002',
    JSON.stringify({
      embed: {
        $type: 'app.bsky.embed.images',
        images: [{image: {ref: {$link: `urn:sha256:${digestA}`}}}],
      },
    }),
  ],
)

const removeIfUnreferenced = path =>
  asUser(ownerId, () =>
    rows('select public.chapchap_delete_unreferenced_blob($1) as deleted', [
      path,
    ]),
  )
assert.equal((await removeIfUnreferenced(pathA))[0].deleted, false)
await db.query(
  'update public.chapchap_profiles set avatar_path=null where id=$1',
  [ownerId],
)
assert.equal((await removeIfUnreferenced(pathA))[0].deleted, false)
await db.query(
  'update public.chapchap_profiles set banner_path=null where id=$1',
  [ownerId],
)
await db.query(
  'update public.chapchap_profiles set avatar_path=$1 where id=$2',
  [pathA, otherId],
)
assert.equal((await removeIfUnreferenced(pathA))[0].deleted, false)
await db.query(
  'update public.chapchap_profiles set avatar_path=null where id=$1',
  [otherId],
)
assert.equal((await removeIfUnreferenced(pathA))[0].deleted, false)
await db.query("delete from public.chapchap_posts where body='first reference'")
assert.equal((await removeIfUnreferenced(pathA))[0].deleted, false)
await db.query("delete from public.chapchap_posts where body='last reference'")
assert.equal((await removeIfUnreferenced(pathA))[0].deleted, true)
assert.equal(
  (await rows('select path from public.chapchap_blobs where path=$1', [pathA]))
    .length,
  0,
)

// A caller cannot use the cleanup RPC or direct DELETE against another owner.
const otherPath = `${otherId}/${digestB}.png`
assert.equal(
  (
    await asUser(ownerId, () =>
      rows('select public.chapchap_delete_unreferenced_blob($1) as deleted', [
        otherPath,
      ]),
    )
  )[0].deleted,
  false,
)
await asUser(ownerId, () =>
  db.query('delete from public.chapchap_blobs where path=$1', [otherPath]),
)
assert.equal(
  (
    await rows('select path from public.chapchap_blobs where path=$1', [
      otherPath,
    ])
  ).length,
  1,
)

// The owner has DELETE privilege and RLS permits their own unreferenced blob.
await asUser(ownerId, () =>
  db.query('delete from public.chapchap_blobs where path=$1', [pathB]),
)
assert.equal(
  (await rows('select path from public.chapchap_blobs where path=$1', [pathB]))
    .length,
  0,
)

console.log(
  'PASS: blob delete is owner-only and cleanup waits for all references',
)
await db.close()
