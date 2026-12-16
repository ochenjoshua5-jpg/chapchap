// Regression: only the owner and viewers of an actually published reference
// may read blob bytes. Runs every migration, including the current policy.
import assert from 'node:assert/strict'
import {readdir, readFile} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()
const a = '11111111-1111-4111-8111-111111111111'
const b = '22222222-2222-4222-8222-222222222222'
const c = '33333333-3333-4333-8333-333333333333'
const d = '44444444-4444-4444-8444-444444444444'
const sameSchool = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const net = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const otherSchool = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const path = n => `${a}/${n.repeat(64)}.png`

// CIDv1(raw, sha2-256), matching the engine's blobCid; independent of SQL.
function cid(hex) {
  const bytes = Buffer.concat([
    Buffer.from('01551220', 'hex'),
    Buffer.from(hex, 'hex'),
  ])
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
  let bits = 0,
    value = 0,
    out = 'b'
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out += alphabet[(value >>> bits) & 31]
    }
  }
  if (bits) out += alphabet[(value << (5 - bits)) & 31]
  return out
}
const imgRecord = link =>
  JSON.stringify({
    $type: 'app.bsky.feed.post',
    text: 'photo',
    embed: {
      $type: 'app.bsky.embed.images',
      images: [
        {
          image: {
            $type: 'blob',
            ref: {$link: link},
            mimeType: 'image/png',
            size: 1,
          },
          alt: '',
        },
      ],
    },
  })
async function read(user, p) {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [
    user,
  ])
  await db.exec('set role authenticated')
  try {
    return (
      await db.query('select path from public.chapchap_blobs where path=$1', [
        p,
      ])
    ).rows.length
  } finally {
    await db.exec('reset role')
  }
}
try {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb not null default '{}'::jsonb,email_confirmed_at timestamptz,created_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
    grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;`)
  for (const file of (await readdir('supabase/migrations'))
    .filter(x => x.endsWith('.sql'))
    .sort())
    await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'))
  const existingSchool = (
    await db.query('select id from public.chapchap_schools limit 1')
  ).rows[0].id
  for (const id of [a, b, c, d])
    await db.query('insert into auth.users(id,email) values ($1,$2)', [
      id,
      `${id}@example.test`,
    ])
  await db.query(
    "insert into public.chapchap_schools(id,network_id,name,handle_suffix) select $1,network_id,'same network school','.same.test' from public.chapchap_schools where id=$2",
    [sameSchool, existingSchool],
  )
  await db.query(
    "insert into public.chapchap_networks(id,name) values ($1,'other network')",
    [net],
  )
  await db.query(
    "insert into public.chapchap_schools(id,network_id,name,handle_suffix) values ($1,$2,'other school','.other.test')",
    [otherSchool, net],
  )
  for (const [id, school, handle] of [
    [a, existingSchool, 'alice'],
    [b, existingSchool, 'bob'],
    [c, otherSchool, 'carol'],
    [d, sameSchool, 'david'],
  ])
    await db.query(
      'insert into public.chapchap_profiles(id,school_id,handle) values ($1,$2,$3)',
      [id, school, handle],
    )
  for (const n of ['a', 'b', 'c', 'd'])
    await db.query(
      "insert into public.chapchap_blobs(owner_id,path,content_type,size,bytes) values ($1,$2,'image/png',1,decode('01','hex'))",
      [a, path(n)],
    )
  await db.query(
    'update public.chapchap_profiles set avatar_path=$1,banner_path=$1 where id=$2',
    [path('a'), a],
  )
  assert.equal(await read(a, path('b')), 1, 'owner reads unpublished media')
  assert.equal(
    await read(b, path('b')),
    0,
    'same-network viewer must not read unpublished media',
  )
  assert.equal(
    await read(b, path('a')),
    1,
    'published avatar and banner visible',
  )
  assert.equal(
    await read(d, path('a')),
    1,
    'same-network cross-school profile media visible',
  )
  assert.equal(
    await read(d, path('b')),
    0,
    'same-network cross-school cannot see drafts',
  )
  assert.equal(await read(c, path('a')), 0, 'other network cannot see avatar')
  const post = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
  await db.query(
    'insert into public.chapchap_posts(id,author_id,body,record) values ($1,$2,$3,$4::jsonb)',
    [post, a, 'photo', imgRecord(cid('c'.repeat(64)))],
  )
  assert.equal(await read(b, path('c')), 1, 'published post image visible')
  assert.equal(
    await read(d, path('c')),
    1,
    'same-network cross-school post image visible',
  )
  assert.equal(
    await read(c, path('c')),
    0,
    'other network cannot see post image',
  )
  await db.query(
    'update public.chapchap_posts set record=$1::jsonb where id=$2',
    [imgRecord('urn:sha256:' + 'c'.repeat(64)), post],
  )
  assert.equal(await read(b, path('c')), 1, 'legacy SHA-256 URN stays visible')
  await db.query('delete from public.chapchap_posts where id=$1', [post])
  assert.equal(
    await read(b, path('c')),
    0,
    'deleted post no longer publishes image',
  )
  await db.query(
    'insert into public.chapchap_posts(id,author_id,body,record) values ($1,$2,$3,$4::jsonb)',
    [post, b, 'forged', imgRecord(cid('d'.repeat(64)))],
  )
  assert.equal(
    await read(b, path('d')),
    0,
    'another author cannot publish owner blob by guessing digest',
  )
  await db.exec('set role anon')
  await assert.rejects(
    db.query('select path from public.chapchap_blobs'),
    /permission denied/,
  )
  await db.exec('reset role')
  // Existing operator tooling explicitly supports reapplying 019 as a repair.
  await db.exec(
    await readFile(
      'supabase/migrations/019_chapchap_core_loop_idempotent.sql',
      'utf8',
    ),
  )
  assert.equal(
    await read(b, path('b')),
    0,
    'repair migration must not reopen private blobs',
  )
  console.log('PASS: published and unpublished blob visibility')
} finally {
  await db.close()
}
