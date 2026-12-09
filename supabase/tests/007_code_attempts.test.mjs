// Guess protection for school access codes (migration 010), against a
// disposable PGlite copy of the real schema. Same shape as
// 006_guest_access.test.mjs: roles anon/authenticated, auth.uid() from the
// request setting, and a JWT claims JSON blob so the is_anonymous flag can be
// exercised.
//
// What is proven here:
//   * five wrong codes in 15 minutes lock a session out, and every attempt
//     afterwards is refused — even with the right code;
//   * the lockout expires with the 15-minute window, and a success clears the
//     count before that;
//   * another session is unaffected by somebody else's failures;
//   * the same rules protect chapchap_enroll, not just guest redemption;
//   * the failures table and its helpers are not reachable by clients.
//
//   PGLITE_MODULE=/path/to/@electric-sql/pglite/dist/index.js \
//     node supabase/tests/007_code_attempts.test.mjs
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()

const ids = {
  netA: 'c0000000-0000-4000-8000-0000000000a1',
  schoolA: 'c1000000-0000-4000-8000-0000000000a1',
  schoolB: 'c1000000-0000-4000-8000-0000000000b1',
  guest1: 'c3000000-0000-4000-8000-0000000000a1',
  guest2: 'c3000000-0000-4000-8000-0000000000a2',
  guest3: 'c3000000-0000-4000-8000-0000000000a3',
  member1: 'c5000000-0000-4000-8000-0000000000b1',
  member2: 'c5000000-0000-4000-8000-0000000000b2',
  member3: 'c5000000-0000-4000-8000-0000000000b3',
}
const CODE_A = 'guard-secret-a'
const CODE_B = 'guard-secret-b'
const LOCKED = /Too many attempts\. Wait 15 minutes\./

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
async function owner(action) {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub', '', false)")
  await db.query("select set_config('request.jwt.claims', '', false)")
  return action()
}

/** Run `action` as an authenticated session with the given JWT claims. */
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

/** A Supabase anonymous session: role authenticated + is_anonymous claim. */
function asGuest(userId, action) {
  return asSession(
    userId,
    {sub: userId, role: 'authenticated', is_anonymous: true},
    action,
  )
}

/** A permanent account: same role, no is_anonymous claim. */
function asMember(userId, action) {
  return asSession(userId, {sub: userId, role: 'authenticated'}, action)
}

const rows = async (sql, params) => (await db.query(sql, params)).rows

/*
 * A rejected code is a normal result, not an error: migration 010 keeps the
 * recorded failure by returning instead of raising, and 011 puts the lockout in
 * that same result once the budget is spent. An already-locked caller is
 * refused with an exception before the code is looked at.
 */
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

/**
 * Failures recorded for a user that still count (inside the 15-minute window),
 * read as the owner because clients cannot read the table at all.
 */
const attempts = userId =>
  owner(
    async () =>
      (
        await rows(
          `select count(*)::int as n from public.chapchap_code_attempts
          where user_id = $1 and failed_at > now() - interval '15 minutes'`,
          [userId],
        )
      )[0].n,
  )

const grants = userId =>
  owner(
    async () =>
      (
        await rows(
          'select count(*)::int as n from public.chapchap_guest_grants where user_id = $1',
          [userId],
        )
      )[0].n,
  )

const profileCount = userId =>
  owner(
    async () =>
      (
        await rows(
          'select count(*)::int as n from public.chapchap_profiles where id = $1',
          [userId],
        )
      )[0].n,
  )

/** Move a user's failures out of the 15-minute window, as time would. */
const age = (userId, minutes) =>
  owner(() =>
    db.query(
      "update public.chapchap_code_attempts set failed_at = now() - ($2 || ' minutes')::interval where user_id = $1",
      [userId, String(minutes)],
    ),
  )

/**
 * Spend `n` wrong codes and describe what each attempt answered:
 * ACCEPTED, REJECTED, LOCKED (the answer said so), or LOCKED_ERROR (raised).
 */
async function failTimes(userId, school, n, code = 'not-the-code') {
  const answers = []
  for (let i = 0; i < n; i++) {
    await redeem(userId, school, code).then(
      answer => {
        const row = answer[0]
        if (!row) return answers.push('REJECTED')
        if (row.granted) return answers.push('ACCEPTED')
        answers.push(row.locked ? 'LOCKED' : 'REJECTED')
      },
      error => answers.push(error.message),
    )
  }
  return answers
}

try {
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
  ]) {
    await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'))
  }
  console.log('PASS: migrations 001-011 apply cleanly')

  await owner(async () => {
    await db.query(
      'insert into auth.users(id) values ($1),($2),($3),($4),($5),($6)',
      [
        ids.guest1,
        ids.guest2,
        ids.guest3,
        ids.member1,
        ids.member2,
        ids.member3,
      ],
    )
    await db.query(
      'insert into public.chapchap_networks(id,name) values ($1,$2)',
      [ids.netA, 'Guard network A'],
    )
    await db.query(
      `insert into public.chapchap_schools(id,network_id,name,handle_suffix,invite_code_hash)
       values ($1,$2,'Guard school A','.guard-a.test',sha256(convert_to($3,'UTF8'))),
              ($4,$5,'Guard school B','.guard-b.test',sha256(convert_to($6,'UTF8')))`,
      [ids.schoolA, ids.netA, CODE_A, ids.schoolB, ids.netA, CODE_B],
    )
  })

  // -------------------------------------------------------------------------
  // the failures table is private
  // -------------------------------------------------------------------------
  await assert.rejects(
    asGuest(ids.guest1, () =>
      rows('select * from public.chapchap_code_attempts'),
    ),
    /permission denied/,
  )
  await assert.rejects(
    asMember(ids.member1, () =>
      rows('select * from public.chapchap_code_attempts'),
    ),
    /permission denied/,
  )
  await assert.rejects(
    asGuest(ids.guest1, () =>
      db.query(
        'insert into public.chapchap_code_attempts(user_id) values ($1)',
        [ids.guest2],
      ),
    ),
    /permission denied/,
  )
  // The helpers themselves are not callable by clients either.
  await assert.rejects(
    asGuest(ids.guest1, () => rows('select public.chapchap_code_locked()')),
    /permission denied/,
  )
  await assert.rejects(
    asMember(ids.member1, () =>
      rows('select public.chapchap_code_failed($1)', [ids.schoolA]),
    ),
    /permission denied/,
  )
  console.log(
    'PASS: chapchap_code_attempts and its helpers are not reachable by clients',
  )

  // -------------------------------------------------------------------------
  // five failures lock the session out — and the fifth says so
  // -------------------------------------------------------------------------
  const answers = await failTimes(ids.guest1, ids.schoolA, 5)
  assert.deepEqual(answers, [
    'REJECTED',
    'REJECTED',
    'REJECTED',
    'REJECTED',
    // The failure that uses up the budget is answered with the lockout, so the
    // student learns it on the screen they are looking at.
    'LOCKED',
  ])
  assert.equal(await attempts(ids.guest1), 5)
  assert.equal(await grants(ids.guest1), 0)
  console.log(
    'PASS: five wrong codes are recorded, and the fifth answers with the lockout',
  )

  await assert.rejects(redeem(ids.guest1, ids.schoolA, CODE_A), LOCKED)
  await assert.rejects(redeem(ids.guest1, ids.schoolA, 'another-wrong'), LOCKED)
  assert.equal(await grants(ids.guest1), 0)
  assert.equal(
    await attempts(ids.guest1),
    5,
    'an attempt made during the lockout must not extend the lockout',
  )
  // A code for a school the guest never tried is refused the same way: the
  // lockout is per user, not per school.
  await assert.rejects(redeem(ids.guest1, ids.schoolB, CODE_B), LOCKED)
  console.log(
    'PASS: the right code is refused during the lockout, and the lockout does not slide',
  )

  // -------------------------------------------------------------------------
  // other users are unaffected
  // -------------------------------------------------------------------------
  const otherGrant = (await redeem(ids.guest2, ids.schoolA, CODE_A))[0]
  assert.equal(otherGrant.granted, true)
  assert.equal(otherGrant.school_id, ids.schoolA)
  // …including one who has failed a few times of their own, short of five.
  assert.deepEqual(
    await failTimes(ids.guest3, ids.schoolA, 4),
    Array(4).fill('REJECTED'),
  )
  assert.equal(
    (await redeem(ids.guest3, ids.schoolA, CODE_A))[0].school_id,
    ids.schoolA,
  )
  console.log('PASS: another session is unaffected by somebody else’s failures')

  // -------------------------------------------------------------------------
  // a success clears the count
  // -------------------------------------------------------------------------
  assert.equal(
    await attempts(ids.guest3),
    0,
    'a successful redeem must clear the caller’s failures',
  )
  // Four more failures after that are tolerated: the right code still works
  // because the count restarted.
  assert.deepEqual(
    await failTimes(ids.guest3, ids.schoolA, 4),
    Array(4).fill('REJECTED'),
  )
  assert.equal(
    (await redeem(ids.guest3, ids.schoolA, CODE_A))[0].school_id,
    ids.schoolA,
  )
  assert.equal(await attempts(ids.guest3), 0)
  console.log('PASS: a successful code clears the failure count')

  // -------------------------------------------------------------------------
  // the lockout expires with the 15-minute window
  // -------------------------------------------------------------------------
  await assert.rejects(redeem(ids.guest1, ids.schoolA, CODE_A), LOCKED)
  // Time passes: the failures leave the window, so the lockout is over.
  await age(ids.guest1, 16)
  const afterWindow = (await redeem(ids.guest1, ids.schoolA, CODE_A))[0]
  assert.equal(afterWindow.school_id, ids.schoolA)
  assert.equal(await grants(ids.guest1), 1)
  assert.equal(await attempts(ids.guest1), 0)
  console.log('PASS: the lockout expires after 15 minutes and access returns')

  // -------------------------------------------------------------------------
  // chapchap_enroll is protected the same way — but it still answers a
  // rejection with no rows (010's shape); only redeem reports the lockout in
  // the answer, because it is the only caller the app ships.
  // -------------------------------------------------------------------------
  const enrollAnswers = []
  for (let i = 0; i < 5; i++) {
    await enroll(
      ids.member1,
      ids.schoolA,
      'dave.guard-a.test',
      'wrong-code',
    ).then(
      created => enrollAnswers.push(created.length ? 'ACCEPTED' : 'REJECTED'),
      error => enrollAnswers.push(error.message),
    )
  }
  assert.deepEqual(enrollAnswers, Array(5).fill('REJECTED'))
  assert.equal(await attempts(ids.member1), 5)
  assert.equal(await profileCount(ids.member1), 0)

  // The right code is refused during the lockout, so no profile is created.
  await assert.rejects(
    enroll(ids.member1, ids.schoolA, 'dave.guard-a.test', CODE_A),
    LOCKED,
  )
  assert.equal(await profileCount(ids.member1), 0)

  // After the window: a bad handle is not a code guess, so it is neither
  // recorded nor hidden by the lockout.
  await age(ids.member1, 16)
  await assert.rejects(
    enroll(ids.member1, ids.schoolA, 'dave.elsewhere.test', CODE_A),
    /Invalid handle for school/,
  )
  assert.equal(
    await attempts(ids.member1),
    0,
    'a wrong handle must not count as a wrong code',
  )
  const profile = (
    await enroll(ids.member1, ids.schoolA, 'dave.guard-a.test', CODE_A)
  )[0]
  assert.equal(profile.handle, 'dave.guard-a.test')
  console.log(
    'PASS: chapchap_enroll locks out after five wrong codes, expires, and ignores bad handles',
  )

  // -------------------------------------------------------------------------
  // an unknown school still counts, and other members enroll normally
  // -------------------------------------------------------------------------
  await failTimes(ids.member2, 'c9999999-0000-4000-8000-0000000000ff', 5)
  assert.equal(await attempts(ids.member2), 5)
  await assert.rejects(
    enroll(ids.member2, ids.schoolA, 'erin.guard-a.test', CODE_A),
    LOCKED,
  )
  const member3Profile = (
    await enroll(ids.member3, ids.schoolA, 'frank.guard-a.test', CODE_A)
  )[0]
  assert.equal(member3Profile.handle, 'frank.guard-a.test')
  console.log(
    'PASS: unknown schools are still counted, and other members enroll normally',
  )

  console.log('\nALL CODE ATTEMPT TESTS PASSED')
} finally {
  await db.close()
}
