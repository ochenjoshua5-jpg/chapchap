// Guests with a school grant see that campus only; network-only grants retain
// network-wide scope. This exercises the real RLS policies in PGlite.
import assert from 'node:assert/strict'
import {readdir, readFile} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()
const ids = {
  network: 'f0000000-0000-4000-8000-000000000001',
  otherNetwork: 'f0000000-0000-4000-8000-000000000002',
  schoolA: 'f1000000-0000-4000-8000-000000000001',
  schoolB: 'f1000000-0000-4000-8000-000000000002',
  schoolC: 'f1000000-0000-4000-8000-000000000003',
  profileA: 'f2000000-0000-4000-8000-000000000001',
  profileB: 'f2000000-0000-4000-8000-000000000002',
  profileC: 'f2000000-0000-4000-8000-000000000003',
  guestSchool: 'f3000000-0000-4000-8000-000000000001',
  guestNetwork: 'f3000000-0000-4000-8000-000000000002',
  postA: 'f4000000-0000-4000-8000-000000000001',
  postB: 'f4000000-0000-4000-8000-000000000002',
  postC: 'f4000000-0000-4000-8000-000000000003',
}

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
const owner = async action => {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub', '', false)")
  await db.query("select set_config('request.jwt.claims', '', false)")
  return action()
}
const asGuest = async (id, action) => {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id])
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({sub: id, role: 'authenticated', is_anonymous: true}),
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
    'insert into public.chapchap_networks(id,name) values ($1,$3),($2,$4)',
    [ids.network, ids.otherNetwork, 'Scope network', 'Other network'],
  )
  await db.query(
    `insert into public.chapchap_schools(id,network_id,name,handle_suffix)
     values ($1,$4,'Scope school A','.scope-a.test'),
            ($2,$4,'Scope school B','.scope-b.test'),
            ($3,$5,'Scope school C','.scope-c.test')`,
    [ids.schoolA, ids.schoolB, ids.schoolC, ids.network, ids.otherNetwork],
  )
  await db.query('insert into auth.users(id) values ($1),($2),($3),($4),($5)', [
    ids.profileA,
    ids.profileB,
    ids.profileC,
    ids.guestSchool,
    ids.guestNetwork,
  ])
  await db.query(
    `insert into public.chapchap_profiles(id,school_id,handle)
     values ($1,$4,'a.scope-a.test'),($2,$5,'b.scope-b.test'),($3,$6,'c.scope-c.test')`,
    [
      ids.profileA,
      ids.profileB,
      ids.profileC,
      ids.schoolA,
      ids.schoolB,
      ids.schoolC,
    ],
  )
  await db.query(
    `insert into public.chapchap_posts(id,author_id,body)
     values ($1,$4,'A post'),($2,$5,'B post'),($3,$6,'C post')`,
    [ids.postA, ids.postB, ids.postC, ids.profileA, ids.profileB, ids.profileC],
  )
  // Even if an anonymous session is accidentally given a profile row, the
  // member's permissive network policy must not widen its school grant.
  await db.query(
    `insert into public.chapchap_profiles(id,school_id,handle)
     values ($1,$2,'anonymous.fixture-a.test')`,
    [ids.guestSchool, ids.schoolA],
  )
  await db.query(
    `insert into public.chapchap_guest_grants(user_id,school_id,network_id)
     values ($1,$3,$5),($2,null,$4)`,
    [ids.guestSchool, ids.guestNetwork, ids.schoolA, ids.network, ids.network],
  )
})

await asGuest(ids.guestSchool, async () => {
  assert.deepEqual(
    (await rows('select id from public.chapchap_profiles order by id')).map(
      r => r.id,
    ),
    [ids.profileA, ids.guestSchool].sort(),
  )
  assert.deepEqual(
    (await rows('select id from public.chapchap_posts order by id')).map(
      r => r.id,
    ),
    [ids.postA],
  )
  assert.equal(
    (
      await rows('select id from public.chapchap_profiles where id=$1', [
        ids.profileB,
      ])
    ).length,
    0,
  )
  assert.equal(
    (
      await rows('select id from public.chapchap_posts where id=$1', [
        ids.postB,
      ])
    ).length,
    0,
  )
})

await asGuest(ids.guestNetwork, async () => {
  assert.deepEqual(
    (await rows('select id from public.chapchap_profiles order by id'))
      .map(r => r.id)
      .sort(),
    [ids.profileA, ids.profileB, ids.guestSchool].sort(),
  )
  assert.deepEqual(
    (await rows('select id from public.chapchap_posts order by id'))
      .map(r => r.id)
      .sort(),
    [ids.postA, ids.postB].sort(),
  )
})

console.log(
  'PASS: school grant is campus-scoped and network-only grant retains network scope',
)
await db.close()
