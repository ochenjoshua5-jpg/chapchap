// Access-code outcome and signup failure contracts from migration 016.
// Runs against an isolated PGlite database; it does not call live Supabase Auth.
import assert from 'node:assert/strict'
import {readdir, readFile} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()

const ids = {
  network: 'e0000000-0000-4000-8000-000000000001',
  schoolA: 'e1000000-0000-4000-8000-000000000001',
  schoolB: 'e1000000-0000-4000-8000-000000000002',
  schoolExpired: 'e1000000-0000-4000-8000-000000000003',
  userGood: 'e2000000-0000-4000-8000-000000000001',
  userDuplicate: 'e2000000-0000-4000-8000-000000000002',
  userWrong: 'e2000000-0000-4000-8000-000000000003',
  userExpired: 'e2000000-0000-4000-8000-000000000004',
  guest: 'e3000000-0000-4000-8000-000000000001',
}
const codes = {
  schoolA: 'code-a',
  schoolB: 'code-b',
  expired: 'old-code',
}

await db.exec(`
  create role anon; create role authenticated; create schema auth;
  create table auth.users (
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

const migrations = (await readdir('supabase/migrations'))
  .filter(file => file.endsWith('.sql'))
  .sort()
for (const file of migrations) {
  await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'))
}

await db.query('insert into public.chapchap_networks(id,name) values ($1,$2)', [
  ids.network,
  'Signup feedback network',
])
await db.query(
  `insert into public.chapchap_schools
     (id,network_id,name,handle_suffix,invite_code_hash,invite_code_expires_at)
   values
     ($1,$4,'Feedback school A','.feedback-a.test',sha256(convert_to($5,'UTF8')),null),
     ($2,$4,'Feedback school B','.feedback-b.test',sha256(convert_to($6,'UTF8')),now() + interval '1 hour'),
     ($3,$4,'Expired feedback school','.feedback-exp.test',sha256(convert_to($7,'UTF8')),now() - interval '1 second')`,
  [
    ids.schoolA,
    ids.schoolB,
    ids.schoolExpired,
    ids.network,
    codes.schoolA,
    codes.schoolB,
    codes.expired,
  ],
)

const rows = async (sql, params = []) => (await db.query(sql, params)).rows
const status = async (school, code) =>
  (
    await rows('select public.chapchap_access_code_status($1,$2) as status', [
      school,
      code,
    ])
  )[0].status

assert.equal(await status(ids.schoolA, codes.schoolA), 'accepted')
assert.equal(await status(ids.schoolA, '123ABC'), 'accepted')
assert.equal(await status(ids.schoolA, codes.schoolB), 'wrong_school')
assert.equal(await status(ids.schoolA, codes.expired), 'expired_code')
assert.equal(await status(ids.schoolA, 'not-a-code'), 'wrong_code')
assert.equal(
  await status('e1000000-0000-4000-8000-000000000099', codes.schoolA),
  'no_school',
)
assert.equal(await status(ids.schoolA, '  '), 'empty_code')

// An explicitly expired universal code is expired, not silently treated as an
// unknown/revoked code. A disabled code without an expiry remains wrong_code.
await db.query(
  `update public.chapchap_access_config
     set universal_code_hash = sha256(convert_to('expired-universal','UTF8')),
         universal_code_expires_at = now() - interval '1 second' where id`,
)
assert.equal(await status(ids.schoolA, 'expired-universal'), 'expired_code')
await db.query(
  `update public.chapchap_access_config
     set universal_code_enabled = false,
         universal_code_hash = sha256(convert_to('disabled-universal','UTF8')),
         universal_code_expires_at = null where id`,
)
assert.equal(await status(ids.schoolA, 'disabled-universal'), 'wrong_code')
await db.query(
  `update public.chapchap_access_config
     set universal_code_enabled = true,
         universal_code_hash = sha256(convert_to('123abc','UTF8')),
         universal_code_expires_at = null where id`,
)

const signup = (id, email, school, username, code) =>
  db.query(
    `insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,$3)`,
    [
      id,
      email,
      {
        chapchap_signup: 'v1',
        chapchap_school_id: school,
        chapchap_username: username,
        chapchap_invite_code: code,
      },
    ],
  )

const expectSqlCode = async (promise, code, marker) => {
  await assert.rejects(promise, error => {
    assert.equal(error.code, code, error.message)
    assert.match(error.message, new RegExp(marker))
    return true
  })
}

await signup(
  ids.userGood,
  'good@example.test',
  ids.schoolA,
  'good-user',
  codes.schoolA,
)
assert.equal(
  (
    await rows('select handle from public.chapchap_profiles where id = $1', [
      ids.userGood,
    ])
  )[0].handle,
  'good-user.feedback-a.test',
)

await expectSqlCode(
  signup(
    ids.userWrong,
    'wrong@example.test',
    ids.schoolA,
    'wrong-user',
    codes.schoolB,
  ),
  'CH003',
  'CHAPCHAP_ACCESS_CODE_WRONG_SCHOOL',
)
await expectSqlCode(
  signup(
    ids.userExpired,
    'expired@example.test',
    ids.schoolA,
    'expired-user',
    codes.expired,
  ),
  'CH002',
  'CHAPCHAP_ACCESS_CODE_EXPIRED',
)
await expectSqlCode(
  signup(
    'e2000000-0000-4000-8000-000000000005',
    'bad-code@example.test',
    ids.schoolA,
    'bad-code-user',
    'not-a-code',
  ),
  'CH001',
  'CHAPCHAP_ACCESS_CODE_WRONG',
)

await expectSqlCode(
  signup(
    ids.userDuplicate,
    'duplicate-username@example.test',
    ids.schoolA,
    'good-user',
    codes.schoolA,
  ),
  'CH004',
  'CHAPCHAP_USERNAME_TAKEN',
)
assert.equal(
  (await rows('select id from auth.users where id = $1', [ids.userDuplicate]))
    .length,
  0,
)

// Simulate the race between the early availability check and the profile
// insert: the unique constraint still maps to the username-specific code.
await db.exec('alter table auth.users disable trigger chapchap_validate_signup')
await expectSqlCode(
  signup(
    'e2000000-0000-4000-8000-000000000006',
    'race-username@example.test',
    ids.schoolA,
    'good-user',
    codes.schoolA,
  ),
  'CH004',
  'CHAPCHAP_USERNAME_TAKEN',
)
await db.exec('alter table auth.users enable trigger chapchap_validate_signup')

assert.equal(
  (
    await rows(
      "select raw_user_meta_data ->> 'chapchap_invite_code' as invite_code from auth.users where id = $1",
      [ids.userGood],
    )
  )[0].invite_code,
  null,
)

// The guest RPC keeps failures non-raising (so the attempt is committed) and
// returns the same machine-readable status that signup uses.
await db.query('insert into auth.users(id) values ($1)', [ids.guest])
const asGuest = async action => {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [
    ids.guest,
  ])
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({sub: ids.guest, role: 'authenticated', is_anonymous: true}),
  ])
  await db.exec('set role authenticated')
  try {
    return await action()
  } finally {
    await db.exec('reset role')
  }
}

await assert.rejects(
  asGuest(() =>
    rows('select public.chapchap_access_code_status($1,$2)', [
      ids.schoolA,
      codes.schoolA,
    ]),
  ),
  /permission denied/,
)

const wrongSchoolAnswer = await asGuest(() =>
  rows('select * from public.chapchap_guest_redeem($1,$2)', [
    ids.schoolA,
    codes.schoolB,
  ]),
)
assert.equal(wrongSchoolAnswer[0].granted, false)
assert.equal(wrongSchoolAnswer[0].failure_code, 'wrong_school')
const expiredAnswer = await asGuest(() =>
  rows('select * from public.chapchap_guest_redeem($1,$2)', [
    ids.schoolA,
    codes.expired,
  ]),
)
assert.equal(expiredAnswer[0].failure_code, 'expired_code')
const failureReasons = await rows(
  `select reason from public.chapchap_code_attempts
    where user_id = $1 order by failed_at`,
  [ids.guest],
)
assert.deepEqual(
  failureReasons.map(row => row.reason),
  ['wrong_school', 'expired_code'],
)

console.log('PASS: access-code status and signup error contracts are distinct')
await db.close()
