// Migration 022 disables the compromised shared code while preserving school
// codes for signup and guest redemption. All codes here are disposable fixtures.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()

const ids = {
  network: 'd0000000-0000-4000-8000-0000000000a1',
  schoolA: 'd1000000-0000-4000-8000-0000000000a1',
  schoolB: 'd1000000-0000-4000-8000-0000000000b1',
  oldGuest: 'd3000000-0000-4000-8000-0000000000a1',
  guest: 'd3000000-0000-4000-8000-0000000000a2',
  member: 'd5000000-0000-4000-8000-0000000000b1',
  signup: 'd7000000-0000-4000-8000-0000000000c1',
}
const codes = {
  schoolA: 'fixture-school-a-code',
  schoolB: 'fixture-school-b-code',
  compromisedFixture: 'fixture-previous-shared-code',
}

await db.exec(`
  create role anon; create role authenticated; create schema auth;
  create table auth.users(id uuid primary key, raw_user_meta_data jsonb);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid
  $$;
  grant usage on schema auth to authenticated;
  grant execute on function auth.uid() to authenticated;
`)

for (const file of [
  '001_chapchap.sql',
  '002_chapchap_post_counters.sql',
  '003_chapchap_signup.sql',
  '004_chapchap_feed_records.sql',
  '005_chapchap_notifications_writes.sql',
  '006_chapchap_reports_review.sql',
  '007_chapchap_report_authorization.sql',
  '008_chapchap_blob_owner_rls.sql',
  '009_chapchap_guest_access.sql',
  '010_chapchap_code_attempts.sql',
  '011_chapchap_code_attempts_answer.sql',
  '012_chapchap_universal_access_code.sql',
]) {
  await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'))
}

const rows = async (sql, params = []) => (await db.query(sql, params)).rows
const owner = async action => {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub', '', false)")
  await db.query("select set_config('request.jwt.claims', '', false)")
  return action()
}
const asSession = async (userId, anonymous, action) => {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [
    userId,
  ])
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({
      sub: userId,
      role: 'authenticated',
      is_anonymous: anonymous,
    }),
  ])
  await db.exec('set role authenticated')
  try {
    return await action()
  } finally {
    await db.exec('reset role')
  }
}

await owner(async () => {
  await db.query(
    `insert into public.chapchap_networks(id,name) values ($1,'Rotation test network')`,
    [ids.network],
  )
  await db.query(
    `insert into public.chapchap_schools
       (id,network_id,name,handle_suffix,invite_code_hash)
     values
       ($1,$3,'Fixture school A','.fixture-a.test',sha256(convert_to($4,'UTF8'))),
       ($2,$3,'Fixture school B','.fixture-b.test',sha256(convert_to($5,'UTF8')))`,
    [ids.schoolA, ids.schoolB, ids.network, codes.schoolA, codes.schoolB],
  )
  await db.query(`insert into auth.users(id) values ($1),($2),($3)`, [
    ids.oldGuest,
    ids.guest,
    ids.member,
  ])
  await db.query(
    `update public.chapchap_access_config
       set universal_code_enabled = true,
           universal_code_hash = sha256(convert_to($1,'UTF8')) where id`,
    [codes.compromisedFixture],
  )
  await db.query(
    `insert into public.chapchap_guest_grants(user_id,school_id,network_id)
     values ($1,$2,$3)`,
    [ids.oldGuest, ids.schoolA, ids.network],
  )
})

await db.exec(
  await readFile(
    'supabase/migrations/022_disable_universal_access.sql',
    'utf8',
  ),
)

const config = await owner(() =>
  rows(
    `select universal_code_enabled, universal_code_hash is null as hash_cleared
     from public.chapchap_access_config where id`,
  ),
)
assert.deepEqual(config[0], {universal_code_enabled: false, hash_cleared: true})
assert.equal(
  (await owner(() => rows('select user_id from public.chapchap_guest_grants')))
    .length,
  0,
)

const accepted = async (school, code) =>
  (
    await owner(() =>
      rows('select public.chapchap_code_accepted($1,$2) as accepted', [
        school,
        code,
      ]),
    )
  )[0].accepted
assert.equal(await accepted(ids.schoolA, codes.schoolA), true)
assert.equal(await accepted(ids.schoolB, codes.schoolB), true)
assert.equal(await accepted(ids.schoolA, codes.schoolB), false)
assert.equal(await accepted(ids.schoolA, codes.compromisedFixture), false)

const redeemed = await asSession(ids.guest, true, () =>
  rows('select * from public.chapchap_guest_redeem($1,$2)', [
    ids.schoolA,
    codes.schoolA,
  ]),
)
assert.equal(redeemed[0].granted, true)
assert.equal(redeemed[0].school_id, ids.schoolA)

await asSession(ids.member, false, () =>
  rows('select * from public.chapchap_enroll($1,$2,$3)', [
    ids.schoolB,
    'fixture-student.fixture-b.test',
    codes.schoolB,
  ]),
)
const enrolled = await owner(() =>
  rows('select school_id from public.chapchap_profiles where id=$1', [
    ids.member,
  ]),
)
assert.equal(enrolled[0].school_id, ids.schoolB)

await owner(() =>
  db.query(
    `insert into auth.users(id,raw_user_meta_data) values ($1,$2::jsonb)`,
    [
      ids.signup,
      JSON.stringify({
        chapchap_signup: 'v1',
        chapchap_school_id: ids.schoolA,
        chapchap_username: 'fixture-signup',
        chapchap_invite_code: codes.schoolA,
      }),
    ],
  ),
)
const signup = await owner(() =>
  rows('select school_id from public.chapchap_profiles where id=$1', [
    ids.signup,
  ]),
)
assert.equal(signup[0].school_id, ids.schoolA)

console.log(
  'PASS: migration 022 disables the shared code and school codes remain usable',
)
await db.close()
