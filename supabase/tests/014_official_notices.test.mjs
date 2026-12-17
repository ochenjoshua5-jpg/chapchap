// Official notice RLS: only teachers/admins may create or retain announcements.
import assert from 'node:assert/strict'
import {readdir, readFile} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()

await db.exec(`
  create role anon; create role authenticated; create schema auth;
  create table auth.users(
    id uuid primary key,
    email text,
    raw_user_meta_data jsonb not null default '{}'::jsonb,
    email_confirmed_at timestamptz,
    created_at timestamptz not null default now()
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

const school = (
  await db.query('select id from public.chapchap_schools limit 1')
).rows[0].id
const student = 'a1000000-0000-4000-8000-000000000001'
const teacher = 'a1000000-0000-4000-8000-000000000002'
const studentPost = 'a2000000-0000-4000-8000-000000000001'
const teacherPost = 'a2000000-0000-4000-8000-000000000002'
for (const id of [student, teacher]) {
  await db.query('insert into auth.users(id) values ($1)', [id])
}
await db.query(
  `insert into public.chapchap_profiles(id,school_id,handle,role)
   values ($1,$3,'notice-student','student'),($2,$3,'notice-teacher','teacher')`,
  [student, teacher, school],
)

const asUser = async (id, action) => {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id])
  await db.exec('set role authenticated')
  try {
    return await action()
  } finally {
    await db.exec('reset role')
  }
}
const insertPost = (id, author, topic) =>
  db.query(
    `insert into public.chapchap_posts(id,author_id,body,feed_topic)
     values ($1,$2,'fixture post',$3)`,
    [id, author, topic],
  )

await assert.rejects(
  asUser(student, () => insertPost(studentPost, student, 'announcements')),
  /row-level security|new row violates row-level security/i,
)
await asUser(teacher, () => insertPost(teacherPost, teacher, 'announcements'))
const allowed = await db.query(
  'select id,feed_topic from public.chapchap_posts where id=$1',
  [teacherPost],
)
assert.deepEqual(allowed.rows, [{id: teacherPost, feed_topic: 'announcements'}])

const ordinaryPost = 'a2000000-0000-4000-8000-000000000003'
await asUser(student, () => insertPost(ordinaryPost, student, 'general'))
await assert.rejects(
  asUser(student, () =>
    db.query(
      "update public.chapchap_posts set feed_topic='announcements' where id=$1",
      [ordinaryPost],
    ),
  ),
  /row-level security|new row violates row-level security/i,
)

console.log(
  'PASS: announcement insert/update policies require a teacher or admin author',
)
await db.close()
