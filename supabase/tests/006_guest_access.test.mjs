// Read-only guest browsing (migration 009), against a disposable PGlite copy of
// the real schema. Same shape as the other tests here: roles anon/authenticated,
// auth.uid() from the request setting, and a JWT claims JSON blob so the
// is_anonymous flag can be exercised.
//
//   PGLITE_MODULE=/path/to/@electric-sql/pglite/dist/index.js \
//     node supabase/tests/006_guest_access.test.mjs
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()

const ids = {
  netA: 'b0000000-0000-4000-8000-0000000000a1',
  netB: 'b0000000-0000-4000-8000-0000000000b1',
  schoolA: 'b1000000-0000-4000-8000-0000000000a1',
  schoolB: 'b1000000-0000-4000-8000-0000000000b1',
  studentA: 'b2000000-0000-4000-8000-0000000000a1',
  studentA2: 'b2000000-0000-4000-8000-0000000000a2',
  studentB: 'b2000000-0000-4000-8000-0000000000b1',
  guestA: 'b3000000-0000-4000-8000-0000000000a1',
  guestB: 'b3000000-0000-4000-8000-0000000000b1',
  postA: 'b4000000-0000-4000-8000-0000000000a1',
  postB: 'b4000000-0000-4000-8000-0000000000b1',
}
const CODE_A = 'guest-secret-a'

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

async function redeem(userId, school, code) {
  return asGuest(userId, () =>
    rows('select * from public.chapchap_guest_redeem($1, $2)', [school, code]),
  )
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

  // -------------------------------------------------------------------------
  // seed: two networks, one school and two members in each, one post each
  // -------------------------------------------------------------------------
  await owner(async () => {
    await db.query(
      'insert into auth.users(id) values ($1),($2),($3),($4),($5)',
      [ids.studentA, ids.studentA2, ids.studentB, ids.guestA, ids.guestB],
    )
    await db.query(
      'insert into public.chapchap_networks(id,name) values ($1,$2),($3,$4)',
      [ids.netA, 'Guest network A', ids.netB, 'Guest network B'],
    )
    await db.query(
      `insert into public.chapchap_schools(id,network_id,name,handle_suffix,invite_code_hash)
       values ($1,$2,$3,$4,sha256(convert_to($5,'UTF8'))), ($6,$7,$8,$9,sha256(convert_to($10,'UTF8')))`,
      [
        ids.schoolA,
        ids.netA,
        'Guest school A',
        '.guest-a.test',
        CODE_A,
        ids.schoolB,
        ids.netB,
        'Guest school B',
        '.guest-b.test',
        'guest-secret-b',
      ],
    )
    await db.query(
      'insert into public.chapchap_profiles(id,school_id,handle) values ($1,$2,$3),($4,$5,$6),($7,$8,$9)',
      [
        ids.studentA,
        ids.schoolA,
        'alice.guest-a.test',
        ids.studentA2,
        ids.schoolA,
        'amara.guest-a.test',
        ids.studentB,
        ids.schoolB,
        'brian.guest-b.test',
      ],
    )
    await db.query(
      'insert into public.chapchap_posts(id,author_id,body) values ($1,$2,$3),($4,$5,$6)',
      [
        ids.postA,
        ids.studentA,
        'network A post',
        ids.postB,
        ids.studentB,
        'network B post',
      ],
    )
    await db.query(
      'insert into public.chapchap_follows(follower_id,followed_id) values ($1,$2)',
      [ids.studentA, ids.studentA2],
    )
    await db.query(
      'insert into public.chapchap_post_likes(actor_id,post_id) values ($1,$2),($3,$4)',
      [ids.studentA, ids.postA, ids.studentB, ids.postB],
    )
    await db.query(
      'insert into public.chapchap_post_reposts(actor_id,post_id) values ($1,$2),($3,$4)',
      [ids.studentA2, ids.postA, ids.studentB, ids.postB],
    )
    await db.query(
      'insert into public.chapchap_notifications(recipient_id,actor_id,post_id,kind) values ($1,$2,$3,$4)',
      [ids.studentA, ids.studentA2, ids.postA, 'like'],
    )
    await db.query(
      'insert into public.chapchap_reports(reporter_id,post_id,reason) values ($1,$2,$3)',
      [ids.studentA, ids.postA, 'spam'],
    )
    await db.query(
      `insert into public.chapchap_blobs(owner_id,content_type,size,path,bytes)
       values ($1,'image/png',3,$2,$3)`,
      [
        ids.studentA,
        `${ids.studentA}/${'c'.repeat(64)}.png`,
        Buffer.from([1, 2, 3]),
      ],
    )
    await db.query(
      `insert into public.chapchap_preferences(profile_id,key,value) values ($1,'x',$2)`,
      [ids.studentA, {hidden: true}],
    )
  })

  // -------------------------------------------------------------------------
  // a guest with no grant sees nothing
  // -------------------------------------------------------------------------
  await asGuest(ids.guestB, async () => {
    assert.equal((await rows('select id from public.chapchap_posts')).length, 0)
    assert.equal(
      (await rows('select id from public.chapchap_profiles')).length,
      0,
    )
    assert.equal(
      (await rows('select * from public.chapchap_follows')).length,
      0,
    )
  })
  console.log('PASS: guest without a grant sees no posts, profiles or follows')

  // -------------------------------------------------------------------------
  // wrong code fails and leaves no grant behind. Since migration 010 a rejection
  // is not an error, so that the recorded failure survives; since 011 it is one
  // row with `granted = false` (and `locked` once the budget is spent). The
  // guessing limit itself is proven in 007_code_attempts.test.mjs.
  // -------------------------------------------------------------------------
  for (const answer of [
    await redeem(ids.guestB, ids.schoolA, 'not-the-code'),
    await redeem(ids.guestB, ids.schoolA, null),
  ]) {
    assert.equal(answer.length, 1)
    assert.equal(answer[0].granted, false)
    assert.equal(answer[0].school_id, null)
  }
  assert.equal(
    (
      await owner(() =>
        rows('select user_id from public.chapchap_guest_grants'),
      )
    ).length,
    0,
  )
  console.log(
    'PASS: wrong code returns no grant and writes no grant',
  )

  // -------------------------------------------------------------------------
  // a guest with a valid grant reads their network, and only their network
  // -------------------------------------------------------------------------
  const grant = (await redeem(ids.guestA, ids.schoolA, CODE_A))[0]
  assert.equal(grant.granted, true)
  assert.equal(grant.school_id, ids.schoolA)
  assert.equal(grant.network_id, ids.netA)
  assert.ok(new Date(grant.expires_at) > new Date())
  console.log('PASS: valid code creates a grant for the school network')

  await asGuest(ids.guestA, async () => {
    const posts = await rows('select id from public.chapchap_posts order by id')
    assert.deepEqual(
      posts.map(r => r.id),
      [ids.postA],
    )

    const profiles = await rows(
      'select id from public.chapchap_profiles order by handle',
    )
    assert.deepEqual(
      profiles.map(r => r.id).sort(),
      [ids.studentA, ids.studentA2].sort(),
    )

    assert.equal(
      (await rows('select * from public.chapchap_follows')).length,
      1,
    )
    const likes = await rows('select actor_id from public.chapchap_post_likes')
    assert.deepEqual(
      likes.map(r => r.actor_id),
      [ids.studentA],
    )
    const reposts = await rows(
      'select actor_id from public.chapchap_post_reposts',
    )
    assert.deepEqual(
      reposts.map(r => r.actor_id),
      [ids.studentA2],
    )
  })
  console.log(
    'PASS: guest with a grant reads network A posts, profiles, follows, likes and reposts',
  )

  await asGuest(ids.guestA, async () => {
    assert.equal(
      (
        await rows('select id from public.chapchap_posts where id = $1', [
          ids.postB,
        ])
      ).length,
      0,
    )
    assert.equal(
      (
        await rows('select id from public.chapchap_profiles where id = $1', [
          ids.studentB,
        ])
      ).length,
      0,
    )
  })
  console.log('PASS: guest cannot read another network’s post or profile')

  // -------------------------------------------------------------------------
  // private surfaces stay private: notifications, reports, blobs, preferences
  // -------------------------------------------------------------------------
  await asGuest(ids.guestA, async () => {
    assert.equal(
      (await rows('select id from public.chapchap_notifications')).length,
      0,
    )
    assert.equal(
      (await rows('select id from public.chapchap_reports')).length,
      0,
    )
    assert.equal((await rows('select id from public.chapchap_blobs')).length, 0)
    assert.equal(
      (await rows('select id from public.chapchap_preferences')).length,
      0,
    )
  })
  console.log(
    'PASS: guest reads no notifications, reports, blobs or preferences',
  )

  // -------------------------------------------------------------------------
  // the grant table itself is not readable
  // -------------------------------------------------------------------------
  await assert.rejects(
    asGuest(ids.guestA, () =>
      rows('select * from public.chapchap_guest_grants'),
    ),
    /permission denied/,
  )
  await assert.rejects(
    asMember(ids.studentA, () =>
      rows('select * from public.chapchap_guest_grants'),
    ),
    /permission denied/,
  )
  console.log(
    'PASS: neither guests nor members can read chapchap_guest_grants directly',
  )

  // -------------------------------------------------------------------------
  // a guest cannot write
  // -------------------------------------------------------------------------
  await asGuest(ids.guestA, async () => {
    await assert.rejects(
      db.query(
        "insert into public.chapchap_posts(author_id,body) values ($1,'guest post')",
        [ids.studentA],
      ),
      /row-level security/,
    )
    await assert.rejects(
      db.query(
        'insert into public.chapchap_post_likes(actor_id,post_id) values ($1,$2)',
        [ids.studentA, ids.postA],
      ),
      /row-level security/,
    )
    await assert.rejects(
      db.query(
        'insert into public.chapchap_follows(follower_id,followed_id) values ($1,$2)',
        [ids.studentA, ids.studentA2],
      ),
      /row-level security/,
    )
    const updated = await db.query(
      "update public.chapchap_posts set body = 'hijacked' where id = $1",
      [ids.postA],
    )
    assert.equal(updated.affectedRows, 0)
    const deleted = await db.query(
      'delete from public.chapchap_posts where id = $1',
      [ids.postA],
    )
    assert.equal(deleted.affectedRows, 0)
    const profileUpdate = await db.query(
      'update public.chapchap_profiles set display_name = $1 where id = $2',
      ['guest', ids.studentA],
    )
    assert.equal(profileUpdate.affectedRows, 0)
  })
  assert.equal(
    (
      await owner(() =>
        rows('select body from public.chapchap_posts where id = $1', [
          ids.postA,
        ]),
      )
    )[0].body,
    'network A post',
  )
  console.log('PASS: guest cannot insert, update or delete content')

  // The restrictive policies are what stop a guest, not just the missing
  // profile: give the guest session a profile of its own and the write is
  // still refused (the permissive insert_own_post policy would allow it).
  await owner(() =>
    db.query(
      "insert into public.chapchap_profiles(id,school_id,handle) values ($1,$2,'guest.guest-a.test')",
      [ids.guestA, ids.schoolA],
    ),
  )
  await asGuest(ids.guestA, async () => {
    await assert.rejects(
      db.query(
        "insert into public.chapchap_posts(author_id,body) values ($1,'guest post')",
        [ids.guestA],
      ),
      /row-level security/,
    )
    const updated = await db.query(
      "update public.chapchap_profiles set display_name = 'guest' where id = $1",
      [ids.guestA],
    )
    assert.equal(updated.affectedRows, 0)
    const deleted = await db.query(
      'delete from public.chapchap_posts where id = $1',
      [ids.postA],
    )
    assert.equal(deleted.affectedRows, 0)
  })
  await owner(() =>
    db.query('delete from public.chapchap_profiles where id = $1', [
      ids.guestA,
    ]),
  )
  console.log(
    'PASS: restrictive policies refuse guest writes even for a guest that has a profile',
  )

  // -------------------------------------------------------------------------
  // a guest cannot enroll (turn the guest session into a real account)
  // -------------------------------------------------------------------------
  await assert.rejects(
    asGuest(ids.guestA, () =>
      rows('select * from public.chapchap_enroll($1, $2, $3)', [
        ids.schoolA,
        'carol.guest-a.test',
        CODE_A,
      ]),
    ),
    /Guests cannot enroll/,
  )
  console.log('PASS: guest cannot call chapchap_enroll')

  // -------------------------------------------------------------------------
  // only guest sessions redeem; a member cannot downgrade into a guest grant
  // -------------------------------------------------------------------------
  await assert.rejects(
    asMember(ids.studentB, () =>
      rows('select * from public.chapchap_guest_redeem($1, $2)', [
        ids.schoolA,
        CODE_A,
      ]),
    ),
    /Guest access is only available to guest sessions/,
  )
  console.log('PASS: a permanent account cannot redeem a guest grant')

  // -------------------------------------------------------------------------
  // expiry
  // -------------------------------------------------------------------------
  await owner(() =>
    db.query(
      "update public.chapchap_guest_grants set expires_at = now() - interval '1 second' where user_id = $1",
      [ids.guestA],
    ),
  )
  await asGuest(ids.guestA, async () => {
    assert.equal((await rows('select id from public.chapchap_posts')).length, 0)
    assert.equal(
      (await rows('select id from public.chapchap_profiles')).length,
      0,
    )
  })
  console.log('PASS: an expired grant sees nothing')

  // -------------------------------------------------------------------------
  // re-redeeming restores access and refreshes the 7-day window
  // -------------------------------------------------------------------------
  const renewed = (await redeem(ids.guestA, ids.schoolA, CODE_A))[0]
  assert.ok(
    new Date(renewed.expires_at) > new Date(Date.now() + 6 * 24 * 3600 * 1000),
  )
  await asGuest(ids.guestA, async () => {
    assert.equal((await rows('select id from public.chapchap_posts')).length, 1)
  })
  console.log('PASS: re-redeeming restores the guest’s read access for 7 days')

  // -------------------------------------------------------------------------
  // members are unaffected by the guest policies
  // -------------------------------------------------------------------------
  await asMember(ids.studentA, async () => {
    const posts = await rows('select id from public.chapchap_posts')
    assert.deepEqual(
      posts.map(r => r.id),
      [ids.postA],
    )
    const inserted = await db.query(
      "insert into public.chapchap_posts(author_id,body) values ($1,'member post') returning id",
      [ids.studentA],
    )
    assert.equal(inserted.rows.length, 1)
  })
  console.log('PASS: members keep their read and write access')

  console.log('\nALL GUEST ACCESS TESTS PASSED')
} finally {
  await db.close()
}
