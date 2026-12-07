import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()
try {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`)
  await db.exec(await readFile('supabase/migrations/001_chapchap.sql', 'utf8'))
  await db.exec(
    await readFile('supabase/migrations/003_chapchap_signup.sql', 'utf8'),
  )
  const school = (
    await db.query(
      "select id from public.chapchap_schools where name = 'Naalya SS Namugongo'",
    )
  ).rows[0].id
  await db.query(
    "update public.chapchap_schools set invite_code_hash = sha256(convert_to('test-secret', 'UTF8')) where id = $1",
    [school],
  )
  const metadata = {
    chapchap_signup: 'v1',
    chapchap_username: 'alice',
    chapchap_school_id: school,
    chapchap_invite_code: 'test-secret',
  }
  const alice = '11111111-1111-4111-8111-111111111111'
  const bob = '22222222-2222-4222-8222-222222222222'
  await assert.rejects(
    db.query('insert into auth.users values ($1,$2)', [
      bob,
      {...metadata, chapchap_invite_code: 'wrong'},
    ]),
    /Invalid school or access code/,
  )
  assert.equal(
    (await db.query('select * from auth.users where id=$1', [bob])).rows.length,
    0,
  )
  await db.query('insert into auth.users values ($1,$2)', [alice, metadata])
  assert.equal(
    (
      await db.query(
        'select handle from public.chapchap_profiles where id=$1',
        [alice],
      )
    ).rows[0].handle,
    'alice.naalyass.ug',
  )
  const stored = (
    await db.query('select raw_user_meta_data from auth.users where id=$1', [
      alice,
    ])
  ).rows[0].raw_user_meta_data
  assert.equal(stored.chapchap_invite_code, undefined)
  await db.query('insert into auth.users values ($1,$2)', [
    bob,
    {other_app: true},
  ])
  assert.equal(
    (
      await db.query('select * from public.chapchap_profiles where id=$1', [
        bob,
      ])
    ).rows.length,
    0,
  )
  console.log(
    'PASS: valid signup creates profile; wrong code rolls back; raw code removed; other apps unaffected',
  )
} finally {
  await db.close()
}
