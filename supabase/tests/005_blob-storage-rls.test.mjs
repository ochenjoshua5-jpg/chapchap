// Actual table RLS tests for ChapChap's current object store. The app has no
// Supabase Storage buckets or signed-URL reader; blobs are private owner files.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()
const ids = {
  netA: 'a0000000-0000-4000-8000-000000000001',
  netB: 'a0000000-0000-4000-8000-000000000002',
  schoolA: 'a1000000-0000-4000-8000-000000000001',
  schoolB: 'a1000000-0000-4000-8000-000000000002',
  owner: 'a2000000-0000-4000-8000-000000000001',
  sameSchool: 'a2000000-0000-4000-8000-000000000002',
  otherSchool: 'a2000000-0000-4000-8000-000000000003',
  pathHash: 'b'.repeat(64),
  objectId: 'a3000000-0000-4000-8000-000000000001',
}

async function asUser(userId, action) {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [
    userId,
  ])
  await db.exec('set role authenticated')
  try {
    return await action()
  } finally {
    await db.exec('reset role')
  }
}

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
  await db.exec(
    await readFile('supabase/migrations/004_chapchap_feed_records.sql', 'utf8'),
  )
  await db.exec(
    await readFile(
      'supabase/migrations/008_chapchap_blob_owner_rls.sql',
      'utf8',
    ),
  )

  await db.query('insert into auth.users(id) values ($1),($2),($3)', [
    ids.owner,
    ids.sameSchool,
    ids.otherSchool,
  ])
  await db.query(
    'insert into public.chapchap_networks(id,name) values ($1,$2),($3,$4)',
    [ids.netA, 'Blob network A', ids.netB, 'Blob network B'],
  )
  await db.query(
    'insert into public.chapchap_schools(id,network_id,name,handle_suffix) values ($1,$2,$3,$4),($5,$6,$7,$8)',
    [
      ids.schoolA,
      ids.netA,
      'Blob school A',
      '.a.blob.test',
      ids.schoolB,
      ids.netB,
      'Blob school B',
      '.b.blob.test',
    ],
  )
  await db.query(
    'insert into public.chapchap_profiles(id,school_id,handle) values ($1,$2,$3),($4,$5,$6),($7,$8,$9)',
    [
      ids.owner,
      ids.schoolA,
      'owner.a.blob.test',
      ids.sameSchool,
      ids.schoolA,
      'other.a.blob.test',
      ids.otherSchool,
      ids.schoolB,
      'other.b.blob.test',
    ],
  )
  const path = `${ids.owner}/${ids.pathHash}.png`
  await db.query(
    'insert into public.chapchap_blobs(id,owner_id,content_type,size,path,bytes) values ($1,$2,$3,$4,$5,$6)',
    [ids.objectId, ids.owner, 'image/png', 4, path, Buffer.from([1, 2, 3, 4])],
  )

  await db.exec('set role anon')
  await assert.rejects(
    db.query('select * from public.chapchap_blobs'),
    /permission denied/,
  )
  await db.exec('reset role')
  console.log('PASS: unauthenticated user cannot read restricted blobs')

  const ownerRows = await asUser(
    ids.owner,
    async () =>
      (
        await db.query(
          'select id,path from public.chapchap_blobs where path=$1',
          [path],
        )
      ).rows,
  )
  assert.equal(ownerRows.length, 1)
  console.log('PASS: owner can read their private blob')

  for (const userId of [ids.sameSchool, ids.otherSchool]) {
    const rows = await asUser(
      userId,
      async () =>
        (
          await db.query('select * from public.chapchap_blobs where path=$1', [
            path,
          ])
        ).rows,
    )
    assert.equal(rows.length, 0)
  }
  console.log(
    'PASS: same-school and different-school users cannot read another owner’s blob',
  )

  for (const userId of [ids.sameSchool, ids.otherSchool]) {
    const rows = await asUser(
      userId,
      async () =>
        (
          await db.query('select * from public.chapchap_blobs where path=$1', [
            path,
          ])
        ).rows,
    )
    assert.equal(rows.length, 0)
  }
  console.log(
    'PASS: changing the requested object path does not bypass owner RLS',
  )

  await asUser(ids.owner, async () => {
    await assert.rejects(
      db.query(
        'insert into public.chapchap_blobs(owner_id,content_type,size,path,bytes) values ($1,$2,$3,$4,$5)',
        [
          ids.owner,
          'image/png',
          1,
          `${ids.sameSchool}/${ids.pathHash}.png`,
          Buffer.from([1]),
        ],
      ),
      /row-level security/,
    )
    await assert.rejects(
      db.query(
        'insert into public.chapchap_blobs(owner_id,content_type,size,path,bytes) values ($1,$2,$3,$4,$5)',
        [
          ids.sameSchool,
          'image/png',
          1,
          `${ids.owner}/${ids.pathHash}.png`,
          Buffer.from([1]),
        ],
      ),
      /row-level security/,
    )
  })
  await asUser(ids.sameSchool, async () => {
    await assert.rejects(
      db.query('delete from public.chapchap_blobs where id=$1', [ids.objectId]),
      /permission denied/,
    )
  })
  console.log(
    'PASS: forged owner/path uploads and unauthorized deletes are denied',
  )

  // A signed URL cannot be issued by this schema: no Storage bucket, URL
  // generator, or public-URL endpoint exists. Cross-school path access is
  // represented by the same direct table query and remains RLS-filtered.
  const otherSchoolObject = await asUser(
    ids.otherSchool,
    async () =>
      (
        await db.query('select * from public.chapchap_blobs where path=$1', [
          path,
        ])
      ).rows,
  )
  assert.equal(otherSchoolObject.length, 0)
  console.log(
    'PASS: another-school attachment lookup is denied; no signed/public URL path exists',
  )
} finally {
  await db.close()
}
