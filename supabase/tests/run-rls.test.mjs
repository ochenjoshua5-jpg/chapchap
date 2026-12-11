// Run with PGLITE_MODULE pointing to a locally installed PGlite entry point.
// This disposable database models auth.uid() and roles, not Supabase Auth itself.
import {readFile} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()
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
    await readFile('supabase/migrations/004_chapchap_feed_records.sql', 'utf8'),
  )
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
  await db.exec(
    await readFile(
      'supabase/migrations/008_chapchap_blob_owner_rls.sql',
      'utf8',
    ),
  )
  await db.exec(await readFile('supabase/tests/rls.sql', 'utf8'), {
    onNotice: notice => {
      if (notice.message?.startsWith('PASS')) console.log(notice.message)
    },
  })
} finally {
  await db.close()
}
