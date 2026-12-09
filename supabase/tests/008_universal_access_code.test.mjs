// The universal access code (migration 012), against a disposable PGlite copy
// of the real schema. Same harness as 007_code_attempts.test.mjs.
//
// What is proven here:
//   * `123abc` is accepted for every school — three different ones, plus a
//     fourth created after the migration ran;
//   * the same code typed as `123ABC`, `" 123abc "` or with a tab/newline is
//     the same code (trimmed and case-folded on both sides);
//   * a wrong code is still refused, and is refused with a recorded reason;
//   * empty input and an unknown school are refused with their own reasons;
//   * each school's own code still works (nothing was replaced);
//   * the universal code enrolls an account, and the signup trigger accepts it;
//   * changing the code later is one row in `chapchap_access_config`;
//   * the config table is not readable or writable by clients;
//   * the 010/011 guess limit is unchanged: five wrong codes still lock out.
//
//   PGLITE_MODULE=/path/to/@electric-sql/pglite/dist/index.js \
//     node supabase/tests/008_universal_access_code.test.mjs
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()

const ids = {
  net: 'd0000000-0000-4000-8000-0000000000a1',
  schoolA: 'd1000000-0000-4000-8000-0000000000a1',
  schoolB: 'd1000000-0000-4000-8000-0000000000b1',
  schoolC: 'd1000000-0000-4000-8000-0000000000c1',
  late: 'd1000000-0000-4000-8000-0000000000d1',
  guest1: 'd3000000-0000-4000-8000-0000000000a1',
  guest2: 'd3000000-0000-4000-8000-0000000000a2',
  guest3: 'd3000000-0000-4000-8000-0000000000a3',
  guest4: 'd3000000-0000-4000-8000-0000000000a4',
  member1: 'd5000000-0000-4000-8000-0000000000b1',
  member2: 'd5000000-0000-4000-8000-0000000000b2',
  signupOk: 'd7000000-0000-4000-8000-0000000000c1',
  signupBad: 'd7000000-0000-4000-8000-0000000000c2',
}
const UNIVERSAL = '123abc'
const CODE_A = 'school-a-own-code'
const CODE_B = 'school-b-own-code'

// ---------------------------------------------------------------------------
// helpers (identical to 007)
// ---------------------------------------------------------------------------
async function owner(action) {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub', '', false)")
  await db.query("select set_config('request.jwt.claims', '', false)")
  return action()
}

async function asSession(userId, claims, action) {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [
    userId,
  ])
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify(claims),
  ])
  await db.exec('set role authenticated')
  try {
    return await action()
  } finally {
    await db.exec('reset role')
  }
}

const asGuest = (userId, action) =>
  asSession(
    userId,
    {sub: userId, role: 'authenticated', is_anonymous: true},
    action,
  )

const asMember = (userId, action) =>
  asSession(userId, {sub: userId, role: 'authenticated'}, action)

const rows = async (sql, params) => (await db.query(sql, params)).rows

const redeem = (userId, school, code) =>
  asGuest(userId, () =>
    rows('select * from public.chapchap_guest_redeem($1, $2)', [school, code]),
  )

const enroll = (userId, school, handle, code) =>
  asMember(userId, () =>
    rows('select * from public.chapchap_enroll($1, $2, $3)', [
      school,
      handle,
      code,
    ]),
  )

const attemptRows = userId =>
  owner(() =>
    rows(
      `select school_id, reason from public.chapchap_code_attempts
        where user_id = $1 order by failed_at`,
      [userId],
    ),
  )

const grantSchool = userId =>
  owner(async () => {
    const found = await rows(
      'select school_id from public.chapchap_guest_grants where user_id = $1',
      [userId],
    )
    return found[0]?.school_id ?? null
  })

const accepted = answer => Boolean(answer[0]?.granted)
const check = (name, condition, detail = '') => {
  assert.ok(condition, `${name}${detail ? ` — ${detail}` : ''}`)
  console.log(`PASS: ${name}`)
}

// ---------------------------------------------------------------------------
// schema
// ---------------------------------------------------------------------------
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
console.log('PASS: migrations 001-012 apply cleanly')

await owner(async () => {
  // The two signup ids are created by the signup trigger test below, so they
  // are not pre-inserted here.
  await db.query(
    `insert into auth.users(id) values ($1),($2),($3),($4),($5),($6)`,
    [ids.guest1, ids.guest2, ids.guest3, ids.guest4, ids.member1, ids.member2],
  )
  await db.query(
    'insert into public.chapchap_networks(id,name) values ($1,$2)',
    [ids.net, 'Universal network'],
  )
  // Three schools, each with its own code and none of them `123abc`.
  await db.query(
    `insert into public.chapchap_schools(id,network_id,name,handle_suffix,invite_code_hash)
     values ($1,$2,'Universal school A','.uni-a.test',sha256(convert_to($3,'UTF8'))),
            ($4,$2,'Universal school B','.uni-b.test',sha256(convert_to($5,'UTF8'))),
            ($6,$2,'Universal school C','.uni-c.test',null)`,
    [ids.schoolA, ids.net, CODE_A, ids.schoolB, CODE_B, ids.schoolC],
  )
})

// ---------------------------------------------------------------------------
// 1. the universal code opens every school
// ---------------------------------------------------------------------------
for (const [label, school] of [
  ['school A', ids.schoolA],
  ['school B', ids.schoolB],
  ['school C (no code of its own)', ids.schoolC],
]) {
  const answer = await redeem(ids.guest1, school, UNIVERSAL)
  check(`123abc opens ${label}`, accepted(answer))
  check(
    `${label}: the grant points at the school that was chosen`,
    (await grantSchool(ids.guest1)) === school,
  )
}

// A school created after the migration ran is covered too: nothing is cached
// per school.
await owner(() =>
  db.query(
    `insert into public.chapchap_schools(id,network_id,name,handle_suffix)
     values ($1,$2,'Universal school D','.uni-d.test')`,
    [ids.late, ids.net],
  ),
)
check(
  '123abc opens a school added after the migration',
  accepted(await redeem(ids.guest2, ids.late, UNIVERSAL)),
)

// ---------------------------------------------------------------------------
// 2. forgiving input: case, spaces, tabs, newlines
// ---------------------------------------------------------------------------
for (const variant of [
  '123ABC',
  '123abc ',
  ' 123abc ',
  '\t123abc\n',
  '  123AbC  ',
]) {
  check(
    `${JSON.stringify(variant)} is accepted`,
    accepted(await redeem(ids.guest3, ids.schoolA, variant)),
  )
}

// ---------------------------------------------------------------------------
// 3. a wrong code still fails, with a reason
// ---------------------------------------------------------------------------
const wrong = await redeem(ids.guest4, ids.schoolA, 'definitely-not-it')
check('a wrong code is refused', !accepted(wrong))
check('a wrong code grants nothing', (await grantSchool(ids.guest4)) === null)
let reasons = await attemptRows(ids.guest4)
check(
  'the wrong code is recorded with reason wrong_code',
  reasons.length === 1 && reasons[0].reason === 'wrong_code',
  JSON.stringify(reasons),
)

const empty = await redeem(ids.guest4, ids.schoolA, '   ')
check('a whitespace-only code is refused', !accepted(empty))
reasons = await attemptRows(ids.guest4)
check(
  'the empty code is recorded with reason empty_code',
  reasons.at(-1)?.reason === 'empty_code',
  JSON.stringify(reasons.at(-1)),
)

const noSchool = await redeem(
  ids.guest4,
  'd1000000-0000-4000-8000-00000000dead',
  UNIVERSAL,
)
check('the universal code needs a real school', !accepted(noSchool))
reasons = await attemptRows(ids.guest4)
check(
  'an unknown school is recorded with reason no_school',
  reasons.at(-1)?.reason === 'no_school',
  JSON.stringify(reasons.at(-1)),
)

// ---------------------------------------------------------------------------
// 4. each school's own code still works
// ---------------------------------------------------------------------------
check(
  "school A's own code still works",
  accepted(await redeem(ids.guest1, ids.schoolA, CODE_A)),
)
check(
  "school B's own code still works",
  accepted(await redeem(ids.guest1, ids.schoolB, CODE_B)),
)
check(
  "school A's code is still refused at school B",
  !accepted(await redeem(ids.guest2, ids.schoolB, CODE_A)),
)

// A success clears the failures the same session had accumulated.
check(
  'an accepted code clears the recorded failures',
  (await attemptRows(ids.guest1)).length === 0,
)

// ---------------------------------------------------------------------------
// 5. the universal code enrolls, and signup accepts it
// ---------------------------------------------------------------------------
const enrolled = await enroll(
  ids.member1,
  ids.schoolB,
  'new-student.uni-b.test',
  UNIVERSAL,
)
check('123abc enrolls an account', enrolled.length === 1)
check(
  'the enrolled profile belongs to the chosen school',
  enrolled[0]?.school_id === ids.schoolB,
  String(enrolled[0]?.school_id),
)
const notEnrolled = await enroll(
  ids.member2,
  ids.schoolA,
  'nope.uni-a.test',
  'nope',
)
check('a wrong code still refuses enrollment', notEnrolled.length === 0)

const signup = (user, school, username, code) =>
  owner(() =>
    db.query(
      `insert into auth.users(id, raw_user_meta_data) values ($1, $2::jsonb)`,
      [
        user,
        JSON.stringify({
          chapchap_signup: 'v1',
          chapchap_school_id: school,
          chapchap_username: username,
          chapchap_invite_code: code,
        }),
      ],
    ),
  )

await signup(ids.signupOk, ids.schoolA, 'universal-signup', '  123ABC ')
check(
  'the signup trigger accepts 123abc for a new account',
  (
    await owner(() =>
      rows('select handle from public.chapchap_profiles where id = $1', [
        ids.signupOk,
      ]),
    )
  )[0]?.handle === 'universal-signup.uni-a.test',
)

await assert.rejects(
  signup(ids.signupBad, ids.schoolA, 'bad-signup', 'not-the-code'),
  /Invalid school or access code/,
)
check('the signup trigger still refuses a wrong code', true)

// ---------------------------------------------------------------------------
// 6. one central place: changing the code is one row
// ---------------------------------------------------------------------------
await owner(() =>
  db.query(
    `update public.chapchap_access_config
        set universal_code_hash = sha256(convert_to('trial-2027','UTF8')),
            updated_at = now()
      where id`,
  ),
)
check(
  'the old universal code stops working after the config row changes',
  !accepted(await redeem(ids.guest2, ids.schoolB, UNIVERSAL)),
)
check(
  'the new universal code works at every school',
  accepted(await redeem(ids.guest2, ids.schoolA, 'TRIAL-2027')) &&
    accepted(await redeem(ids.guest3, ids.schoolC, ' trial-2027 ')),
)

// Disabling the universal code leaves the per-school codes intact.
await owner(() =>
  db.query(
    'update public.chapchap_access_config set universal_code_enabled = false where id',
  ),
)
check(
  'disabling the universal code refuses it',
  !accepted(await redeem(ids.guest1, ids.schoolA, 'trial-2027')),
)
check(
  'per-school codes still work while the universal one is disabled',
  accepted(await redeem(ids.guest1, ids.schoolA, CODE_A)),
)

// ---------------------------------------------------------------------------
// 7. the config is private, and the guess limit is unchanged
// ---------------------------------------------------------------------------
await assert.rejects(
  asGuest(ids.guest1, () =>
    rows('select * from public.chapchap_access_config'),
  ),
  /permission denied/,
)
await assert.rejects(
  asMember(ids.member1, () =>
    rows(
      `update public.chapchap_access_config set universal_code_enabled = false`,
    ),
  ),
  /permission denied/,
)
await assert.rejects(
  asMember(ids.member1, () =>
    rows('select * from public.chapchap_code_accepted($1,$2)', [
      ids.schoolA,
      UNIVERSAL,
    ]),
  ),
  /permission denied/,
)
check('the config table and the code check are not reachable by clients', true)

await owner(() =>
  db.query(
    'update public.chapchap_access_config set universal_code_enabled = true where id',
  ),
)
// A fresh session burns its five attempts on wrong codes; the sixth is refused
// before the code is looked at, exactly as migration 010/011 left it.
const guest5 = 'd3000000-0000-4000-8000-0000000000a9'
await owner(() => db.query('insert into auth.users(id) values ($1)', [guest5]))
let sawLockout = false
for (let i = 0; i < 5; i++) {
  const answer = await redeem(guest5, ids.schoolA, `wrong-${i}`)
  if (answer[0]?.locked) sawLockout = true
}
check('the fifth wrong code reports the lockout', sawLockout)
await assert.rejects(
  redeem(guest5, ids.schoolA, UNIVERSAL),
  /Too many attempts\. Wait 15 minutes\./,
)
check('the lockout still refuses the universal code too', true)

console.log('\nAll universal access code checks passed.')
