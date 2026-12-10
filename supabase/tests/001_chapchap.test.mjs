// Set PGLITE_MODULE to the PGlite module entry point if installed outside this repo.
const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
const db = new PGlite()
await db.exec(
  `create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$; grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;`,
)
await db.exec(await readFile('supabase/migrations/001_chapchap.sql', 'utf8'))
const user1 = '11111111-1111-4111-8111-111111111111',
  user2 = '22222222-2222-4222-8222-222222222222'
await db.query('insert into auth.users(id) values ($1),($2)', [user1, user2])
const s = (
  await db.query(
    "select id from public.chapchap_schools where name='Naalya SS Namugongo'",
  )
).rows[0].id
await db.query(
  "update public.chapchap_schools set invite_code_hash = sha256(convert_to('correct-code','UTF8')) where id = $1",
  [s],
)
await db.exec(
  `set role authenticated; select set_config('request.jwt.claim.sub','${user1}',false);`,
)
await assert.rejects(
  db.query("select public.chapchap_enroll($1, 'student.naalyass.ug', 'bad')", [
    s,
  ]),
  /Invalid school access code/,
)
await assert.rejects(
  db.query(
    "select public.chapchap_enroll($1, 'student.bweyogerere.naalyass.ug', 'correct-code')",
    [s],
  ),
  /Invalid handle/,
)
assert.equal(
  (await db.query('select * from public.chapchap_profiles')).rows.length,
  0,
)
await db.query(
  "select public.chapchap_enroll($1, 'student.naalyass.ug', 'correct-code')",
  [s],
)
assert.equal(
  (await db.query('select * from public.chapchap_profiles')).rows.length,
  1,
)
await assert.rejects(
  db.query("update public.chapchap_profiles set role='admin'"),
  /permission denied/,
)
await db.query(
  "insert into public.chapchap_posts (author_id,body) values ($1,'Test post')",
  [user1],
)
await db.exec(`select set_config('request.jwt.claim.sub','${user2}',false);`)
assert.equal(
  (await db.query('select * from public.chapchap_posts')).rows.length,
  0,
)
await assert.rejects(
  db.query(
    "insert into public.chapchap_posts (author_id,body) values ($1,'forged')",
    [user1],
  ),
  /row-level security/,
)
console.log(
  'PASS: migration, enrollment, role escalation, membership and post RLS',
)
await db.close()
