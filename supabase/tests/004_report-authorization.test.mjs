// Exercises actual PostgreSQL RLS with separate authenticated database roles and
// JWT subject claims in disposable PGlite, not frontend mocks or service-role reads.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()
const ids = {
  netA: 'f0000000-0000-4000-8000-000000000001',
  netB: 'f0000000-0000-4000-8000-000000000002',
  schoolA: 'f1000000-0000-4000-8000-000000000001',
  schoolB: 'f1000000-0000-4000-8000-000000000002',
  studentA: 'f2000000-0000-4000-8000-000000000001',
  studentA2: 'f2000000-0000-4000-8000-000000000002',
  studentB: 'f2000000-0000-4000-8000-000000000003',
  teacherA: 'f2000000-0000-4000-8000-000000000004',
  teacherB: 'f2000000-0000-4000-8000-000000000005',
  moderatorA: 'f2000000-0000-4000-8000-000000000006',
  attacker: 'f2000000-0000-4000-8000-000000000007',
  postA: 'f3000000-0000-4000-8000-000000000001',
  postB: 'f3000000-0000-4000-8000-000000000002',
  reportA: 'f4000000-0000-4000-8000-000000000001',
  reportB: 'f4000000-0000-4000-8000-000000000002',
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
    await readFile(
      'supabase/migrations/006_chapchap_reports_review.sql',
      'utf8',
    ),
  )
  await db.exec(
    await readFile(
      'supabase/migrations/007_chapchap_report_authorization.sql',
      'utf8',
    ),
  )

  await db.query(
    'insert into auth.users(id) values ' +
      Object.values(ids)
        .filter(id => id.startsWith('f200'))
        .map(id => `('${id}')`)
        .join(','),
  )
  await db.query(
    'insert into public.chapchap_networks(id,name) values ($1,$2),($3,$4)',
    [ids.netA, 'Network A', ids.netB, 'Network B'],
  )
  await db.query(
    'insert into public.chapchap_schools(id,network_id,name,handle_suffix) values ($1,$2,$3,$4),($5,$6,$7,$8)',
    [
      ids.schoolA,
      ids.netA,
      'School A',
      '.a.example',
      ids.schoolB,
      ids.netB,
      'School B',
      '.b.example',
    ],
  )
  const profiles = [
    [ids.studentA, ids.schoolA, 'student-a', 'student'],
    [ids.studentA2, ids.schoolA, 'student-a2', 'student'],
    [ids.studentB, ids.schoolB, 'student-b', 'student'],
    [ids.teacherA, ids.schoolA, 'teacher-a', 'teacher'],
    [ids.teacherB, ids.schoolB, 'teacher-b', 'teacher'],
    [ids.moderatorA, ids.schoolA, 'moderator-a', 'student'],
    [ids.attacker, ids.schoolA, 'attacker', 'admin'],
  ]
  for (const [id, schoolId, handle, role] of profiles) {
    await db.query(
      'insert into public.chapchap_profiles(id,school_id,handle,role) values ($1,$2,$3,$4)',
      [id, schoolId, `${handle}.example`, role],
    )
  }
  await db.query(
    'insert into public.chapchap_report_moderator_memberships(user_id,school_id,role) values ($1,$2,$3),($4,$5,$6),($7,$8,$9)',
    [
      ids.teacherA,
      ids.schoolA,
      'teacher',
      ids.teacherB,
      ids.schoolB,
      'teacher',
      ids.moderatorA,
      ids.schoolA,
      'moderator',
    ],
  )
  await db.query(
    'insert into public.chapchap_posts(id,author_id,body) values ($1,$2,$3),($4,$5,$6)',
    [ids.postA, ids.studentA2, 'post A', ids.postB, ids.studentB, 'post B'],
  )
  await db.query(
    'insert into public.chapchap_reports(id,reporter_id,post_id,reason) values ($1,$2,$3,$4),($5,$6,$7,$8)',
    [
      ids.reportA,
      ids.studentA,
      ids.postA,
      'private A',
      ids.reportB,
      ids.studentB,
      ids.postB,
      'private B',
    ],
  )
  await db.query(
    'insert into public.chapchap_report_reviews(report_id,reviewer_id,status,moderation_notes) values ($1,$2,$3,$4)',
    [ids.reportB, ids.teacherB, 'under_review', 'private B moderation note'],
  )

  // Anonymous users cannot read or submit reports.
  await db.exec('set role anon')
  await assert.rejects(
    db.query('select * from public.chapchap_reports'),
    /permission denied/,
  )
  await assert.rejects(
    db.query('select * from public.chapchap_reports_review'),
    /permission denied/,
  )
  await db.exec('reset role')
  console.log('PASS: unauthenticated report-review access denied')

  // Student A can submit a report but can list only their own reports and cannot
  // see reviewer rows/notes or perform any review write.
  await asUser(ids.studentA, async () => {
    await db.query(
      'insert into public.chapchap_reports(reporter_id,post_id,reason) values ($1,$2,$3)',
      [ids.studentA, ids.postA, 'new allowed report'],
    )
    assert.deepEqual(
      (
        await db.query(
          'select id from public.chapchap_reports where id in ($1,$2) order by id',
          [ids.reportA, ids.reportB],
        )
      ).rows.map(x => x.id),
      [ids.reportA],
    )
    assert.equal(
      (await db.query('select * from public.chapchap_reports_review')).rows
        .length,
      0,
    )
    await assert.rejects(
      db.query(
        'insert into public.chapchap_report_reviews(report_id,reviewer_id,status,moderation_notes) values ($1,$2,$3,$4)',
        [ids.reportA, ids.studentA, 'resolved', 'student note'],
      ),
      /row-level security/,
    )
    assert.equal(
      (
        await db.query(
          'update public.chapchap_report_reviews set status=$1 where report_id=$2 returning report_id',
          ['resolved', ids.reportA],
        )
      ).rows.length,
      0,
    )
  })
  await asUser(ids.studentB, async () => {
    assert.deepEqual(
      (
        await db.query(
          'select id from public.chapchap_reports where id in ($1,$2) order by id',
          [ids.reportA, ids.reportB],
        )
      ).rows.map(x => x.id),
      [ids.reportB],
    )
    assert.equal(
      (await db.query('select * from public.chapchap_reports_review')).rows
        .length,
      0,
    )
    assert.equal(
      (await db.query('select * from public.chapchap_report_reviews')).rows
        .length,
      0,
    )
    await assert.rejects(
      db.query('update public.chapchap_reports set reason=$1 where id=$2', [
        'tampered',
        ids.reportB,
      ]),
      /permission denied/,
    )
  })
  console.log(
    'PASS: students A and B submit reports but cannot list others, read notes, review, or change reports',
  )

  // Exact school scope is tested across two networks and schools. Teachers and
  // moderators do not inherit review permission from the profile role field.
  const teacherAReports = await asUser(ids.teacherA, async () =>
    (
      await db.query(
        'select id from public.chapchap_reports_review where id in ($1,$2) order by id',
        [ids.reportA, ids.reportB],
      )
    ).rows.map(x => x.id),
  )
  assert.deepEqual(teacherAReports, [ids.reportA])
  await asUser(ids.teacherA, async () => {
    assert.equal(
      (
        await db.query(
          'update public.chapchap_report_reviews set status=$1 where report_id=$2 returning report_id',
          ['resolved', ids.reportB],
        )
      ).rows.length,
      0,
    )
  })
  const teacherBReports = await asUser(ids.teacherB, async () =>
    (
      await db.query(
        'select id from public.chapchap_reports_review where id in ($1,$2) order by id',
        [ids.reportA, ids.reportB],
      )
    ).rows.map(x => x.id),
  )
  assert.deepEqual(teacherBReports, [ids.reportB])
  const moderatorAReports = await asUser(ids.moderatorA, async () =>
    (
      await db.query(
        'select id from public.chapchap_reports_review where id in ($1,$2) order by id',
        [ids.reportA, ids.reportB],
      )
    ).rows.map(x => x.id),
  )
  assert.deepEqual(moderatorAReports, [ids.reportA])
  console.log(
    'PASS: teachers/moderators can review only reports in their assigned school',
  )

  // An attacker with profile.role='admin' cannot review or assign themself.
  await asUser(ids.attacker, async () => {
    assert.equal(
      (await db.query('select * from public.chapchap_reports_review')).rows
        .length,
      0,
    )
    await assert.rejects(
      db.query(
        'insert into public.chapchap_report_moderator_memberships(user_id,school_id,role) values ($1,$2,$3)',
        [ids.attacker, ids.schoolA, 'moderator'],
      ),
      /permission denied/,
    )
    await assert.rejects(
      db.query(
        'insert into public.chapchap_report_reviews(report_id,reviewer_id,status,assigned_to) values ($1,$2,$3,$4)',
        [ids.reportA, ids.attacker, 'resolved', ids.attacker],
      ),
      /row-level security/,
    )
  })
  console.log(
    'PASS: client cannot self-assign moderator membership or use profile role to review',
  )

  // A School A reviewer cannot assign a School B teacher. Authorized School A
  // moderator can change status and notes, visible only to reviewers.
  await asUser(ids.moderatorA, async () => {
    await assert.rejects(
      db.query(
        'insert into public.chapchap_report_reviews(report_id,reviewer_id,status,assigned_to) values ($1,$2,$3,$4)',
        [ids.reportA, ids.moderatorA, 'under_review', ids.teacherB],
      ),
      /row-level security/,
    )
    await db.query(
      'insert into public.chapchap_report_reviews(report_id,reviewer_id,status,moderation_notes,assigned_to) values ($1,$2,$3,$4,$5)',
      [
        ids.reportA,
        ids.moderatorA,
        'under_review',
        'private moderator note',
        ids.teacherA,
      ],
    )
    await db.query(
      'update public.chapchap_report_reviews set status=$1, moderation_notes=$2 where report_id=$3',
      ['resolved', 'reviewed', ids.reportA],
    )
  })
  await asUser(ids.studentA, async () => {
    assert.equal(
      (await db.query('select * from public.chapchap_report_reviews')).rows
        .length,
      0,
    )
    assert.equal(
      (await db.query('select * from public.chapchap_reports_review')).rows
        .length,
      0,
    )
  })
  const schoolBReviewIds = await asUser(ids.teacherB, async () =>
    (
      await db.query('select report_id from public.chapchap_report_reviews')
    ).rows.map(row => row.report_id),
  )
  assert.deepEqual(schoolBReviewIds, [ids.reportB])
  console.log(
    'PASS: authorized review/status update works; cross-school assignment and student note access denied',
  )
} finally {
  await db.close()
}
