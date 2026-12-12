#!/usr/bin/env node
/**
 * Backend verification: every migration, in order, on a fresh database, then
 * every SQL test in supabase/tests.
 *
 * Why this exists: `supabase db push` needs a live project and the Supabase
 * CLI, neither of which is available in every environment (and not in CI for
 * this repo). PGlite is a real Postgres in WASM, so the schema, triggers and
 * row-level security can all be exercised here exactly as they are written.
 *
 * What it does
 *   1. Boots an empty PGlite database and installs the small Supabase shim the
 *      migrations expect: the `anon` and `authenticated` roles, an `auth.users`
 *      table and `auth.uid()`.
 *   2. Applies supabase/migrations/*.sql in filename order. The first file that
 *      fails is reported with its position in the order and the Postgres error.
 *   3. Runs the signup-trigger check: a user inserted with the metadata
 *      {chapchap_signup, chapchap_school_id, chapchap_username,
 *      chapchap_invite_code} must get a chapchap_profiles row, and must then be
 *      able to read that row under RLS as `authenticated`.
 *   4. Runs every supabase/tests/*.test.mjs file in its own process.
 *
 * Usage:
 *   node scripts/supabase-verify.mjs
 *   PGLITE_MODULE=/path/to/@electric-sql/pglite/dist/index.js node scripts/supabase-verify.mjs
 *
 * Exits non-zero if any migration, check or test fails.
 */

import {readdir, readFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {dirname, join, relative, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const migrationsDir = join(root, 'supabase', 'migrations')
const testsDir = join(root, 'supabase', 'tests')

const results = []
const record = (name, ok, detail = '') => {
  results.push({name, ok, detail})
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

/** The dashboard pieces the migrations assume exist. */
const SUPABASE_SHIM = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (
    id uuid primary key,
    email text,
    raw_user_meta_data jsonb not null default '{}'::jsonb,
    email_confirmed_at timestamptz,
    created_at timestamptz not null default now()
  );
  create function auth.uid() returns uuid
    language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
`

async function applyMigrations(db) {
  await db.exec(SUPABASE_SHIM)
  const files = (await readdir(migrationsDir))
    .filter(f => f.endsWith('.sql'))
    .sort()

  for (let i = 0; i < files.length; i++) {
    const file = files[i]
    const sql = await readFile(join(migrationsDir, file), 'utf8')
    try {
      await db.exec(sql)
      record(
        `migration ${String(i + 1).padStart(2, '0')}/${files.length} ${file}`,
        true,
      )
    } catch (error) {
      record(
        `migration ${String(i + 1).padStart(2, '0')}/${files.length} ${file}`,
        false,
        String(error?.message || error).split('\n')[0],
      )
      return false
    }
  }
  return true
}

/**
 * 019 has to converge from every state a real project can be in, because 013
 * could not: it is the migration you paste to *repair* a project where 013
 * half-applied.
 *
 * Four scenarios, each on its own fresh database:
 *
 *   fresh     - 001..018, then 019: the migration itself.
 *   012       - 001..012, then 019: a project that never got 013 at all.
 *   013       - 001..013, then 019: a project where 013 applied fully.
 *   twice     - 001..018, 019, 019: the re-run an operator will do.
 *
 * Each one then asserts the same end state, so a repair that only works from one
 * starting point fails loudly.
 */
async function checkIdempotentCoreLoop() {
  const scenarios = [
    {name: 'fresh (001..018 then 019)', upTo: '018', apply19First: false},
    {name: 'from 012 state', upTo: '012', apply19First: false},
    {name: 'from 013-applied state', upTo: '013', apply19First: false},
    {name: 'applied twice', upTo: '018', apply19First: true},
  ]

  for (const scenario of scenarios) {
    const db = new PGlite()
    try {
      await db.exec(SUPABASE_SHIM)
      const files = (await readdir(migrationsDir))
        .filter(f => f.endsWith('.sql'))
        .sort()

      let applied = true
      for (const file of files) {
        if (file > `${scenario.upTo}_`) break
        const sql = await readFile(join(migrationsDir, file), 'utf8')
        try {
          await db.exec(sql)
        } catch (error) {
          record(
            `019 ${scenario.name}: setup ${file}`,
            false,
            String(error?.message || error).split('\n')[0],
          )
          applied = false
          break
        }
      }
      if (!applied) continue

      const migration = await readFile(
        join(migrationsDir, '019_chapchap_core_loop_idempotent.sql'),
        'utf8',
      )
      try {
        await db.exec(migration)
        if (scenario.apply19First) await db.exec(migration)
        record(`019 ${scenario.name}: applies`, true)
      } catch (error) {
        record(
          `019 ${scenario.name}: applies`,
          false,
          String(error?.message || error).split('\n')[0],
        )
        continue
      }

      const checks = await verifyCoreLoopState(db)
      for (const check of checks) {
        record(`019 ${scenario.name}: ${check.name}`, check.ok, check.detail)
      }
    } finally {
      await db.close()
    }
  }
}

/** The end state 019 promises, asserted once per scenario above. */
async function verifyCoreLoopState(db) {
  const out = []
  const push = (name, ok, detail = '') => out.push({name, ok, detail})

  const columns = await db.query(`
    select column_name from information_schema.columns
     where table_schema = 'public' and table_name = 'chapchap_profiles'
       and column_name in ('description', 'avatar_path')
  `)
  push(
    'profile columns exist',
    columns.rows.length === 2,
    `${columns.rows.length}/2`,
  )

  const insertGrants = await db.query(`
    select column_name from information_schema.column_privileges
     where table_schema = 'public' and table_name = 'chapchap_posts'
       and grantee = 'authenticated' and privilege_type = 'INSERT'
       and column_name in ('id','author_id','body','text','record',
                           'feed_topic','root_id','reply_to_id','quote_id','created_at')
  `)
  push(
    'posts insert grants',
    insertGrants.rows.length === 10,
    `${insertGrants.rows.length}/10`,
  )

  const updateGrants = await db.query(`
    select column_name from information_schema.column_privileges
     where table_schema = 'public' and table_name = 'chapchap_profiles'
       and grantee = 'authenticated' and privilege_type = 'UPDATE'
       and column_name in ('display_name','description','avatar_path')
  `)
  push(
    'profiles update grants',
    updateGrants.rows.length === 3,
    `${updateGrants.rows.length}/3`,
  )

  const policy = await db.query(`
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'chapchap_blobs'
       and policyname = 'read_network_blob'
  `)
  push(
    'read_network_blob policy',
    policy.rows.length === 1,
    `${policy.rows.length}/1`,
  )

  const triggers = await db.query(`
    select distinct tgname from pg_trigger
     where not tgisinternal
       and tgname in ('chapchap_like_count','chapchap_repost_count','chapchap_reply_count')
  `)
  push(
    'counter triggers',
    triggers.rows.length === 3,
    `${triggers.rows.length}/3`,
  )

  const fns = await db.query(`
    select p.proname from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('chapchap_refresh_like_count',
                         'chapchap_refresh_repost_count',
                         'chapchap_refresh_reply_count')
  `)
  push('counter functions', fns.rows.length === 3, `${fns.rows.length}/3`)

  // The 002 delta functions must be gone, or a project that applied 002 but not
  // 013 would double-count through both sets of triggers.
  const legacy = await db.query(`
    select p.proname from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('chapchap_adjust_reaction_count','chapchap_adjust_reply_count')
  `)
  push(
    'legacy delta functions removed',
    legacy.rows.length === 0,
    `${legacy.rows.length} left`,
  )

  const indexes = await db.query(`
    select indexname from pg_indexes
     where schemaname = 'public'
       and indexname in ('chapchap_follows_follower_followed_key',
                         'chapchap_post_likes_actor_post_key',
                         'chapchap_post_reposts_actor_post_key')
  `)
  push(
    'idempotent upsert indexes',
    indexes.rows.length === 3,
    `${indexes.rows.length}/3`,
  )

  return out
}

async function checkSignupTrigger(db) {
  const schoolId = (
    await db.query(
      `select id from public.chapchap_schools where name = 'Naalya SS Namugongo'`,
    )
  ).rows[0]?.id
  if (!schoolId) {
    record('signup trigger: school catalogue seeded', false, 'no schools')
    return
  }
  record('signup trigger: school catalogue seeded', true, `school ${schoolId}`)

  // The school's own code, written the way the app writes it.
  await db.query(
    `update public.chapchap_schools
        set invite_code_hash = sha256(convert_to('verify-code', 'UTF8'))
      where id = $1`,
    [schoolId],
  )

  const userId = '33333333-3333-4333-8333-333333333333'
  try {
    await db.query(
      `insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
       values ($1, $2, $3::jsonb, now())`,
      [
        userId,
        'trigger-check@example.test',
        JSON.stringify({
          chapchap_signup: 'v1',
          chapchap_school_id: schoolId,
          chapchap_username: 'triggercheck',
          chapchap_invite_code: 'verify-code',
        }),
      ],
    )
  } catch (error) {
    record(
      'signup trigger: metadata insert accepted',
      false,
      String(error?.message || error).split('\n')[0],
    )
    return
  }
  record('signup trigger: metadata insert accepted', true)

  const profile = (
    await db.query(
      `select id, handle, school_id, role from public.chapchap_profiles where id = $1`,
      [userId],
    )
  ).rows[0]
  record(
    'signup trigger: chapchap_profiles row created',
    Boolean(profile),
    profile ? `handle ${profile.handle}` : 'no profile row',
  )
  if (!profile) return

  record(
    'signup trigger: handle is username + school suffix',
    profile.handle.endsWith('.naalyass.ug') &&
      profile.handle.startsWith('triggercheck'),
    profile.handle,
  )
  record(
    'signup trigger: role defaults to student',
    profile.role === 'student',
    String(profile.role),
  )

  const metadata = (
    await db.query(`select raw_user_meta_data from auth.users where id = $1`, [
      userId,
    ])
  ).rows[0].raw_user_meta_data
  record(
    'signup trigger: access code never stored in auth metadata',
    metadata.chapchap_invite_code === undefined,
    JSON.stringify(metadata),
  )

  // A wrong code must not create a user at all.
  let rejected = false
  try {
    await db.query(
      `insert into auth.users (id, email, raw_user_meta_data)
       values ($1, $2, $3::jsonb)`,
      [
        '44444444-4444-4444-8444-444444444444',
        'trigger-bad@example.test',
        JSON.stringify({
          chapchap_signup: 'v1',
          chapchap_school_id: schoolId,
          chapchap_username: 'badcode',
          chapchap_invite_code: 'not-the-code',
        }),
      ],
    )
  } catch {
    rejected = true
  }
  record('signup trigger: a wrong code is refused', rejected)

  // RLS: the new user reads their own profile as `authenticated`.
  await db.exec(`
    set role authenticated;
    select set_config('request.jwt.claim.sub', '${userId}', false);
  `)
  try {
    const own = (
      await db.query(
        `select handle from public.chapchap_profiles where id = $1`,
        [userId],
      )
    ).rows
    record(
      'RLS: new user reads their own profile',
      own.length === 1,
      `${own.length} row(s)`,
    )
    const all = (
      await db.query(`select count(*)::int as n from public.chapchap_profiles`)
    ).rows[0].n
    record(
      'RLS: only network profiles are visible',
      all === 1,
      `${all} visible`,
    )
  } catch (error) {
    record(
      'RLS: new user reads their own profile',
      false,
      String(error?.message || error).split('\n')[0],
    )
  } finally {
    await db.exec(
      `reset role; select set_config('request.jwt.claim.sub', '', false);`,
    )
  }
}

/**
 * The repair script has to work on the accounts it is written for: a user row
 * with no ChapChap metadata and no profile. Prove it end to end, including the
 * re-run case, so nobody discovers a broken snippet during an incident.
 */
async function checkRepairScript(db, schoolId) {
  const userId = '55555555-5555-4555-8555-555555555555'
  await db.query(
    `insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
     values ($1, $2, '{}'::jsonb, now())`,
    [userId, 'stranded@example.test'],
  )

  const stranded = (
    await db.query(
      `select count(*)::int as n from public.chapchap_profiles where id = $1`,
      [userId],
    )
  ).rows[0].n
  record(
    'repair: stranded account starts with no profile',
    stranded === 0,
    `${stranded} row(s)`,
  )

  const repairSql = await readFile(
    join(root, 'supabase', 'checks', 'repair-profile.sql'),
    'utf8',
  )
  await db.query(`select set_config('chapchap.repair_email', $1, false)`, [
    'stranded@example.test',
  ])
  await db.query(`select set_config('chapchap.repair_school', $1, false)`, [
    schoolId,
  ])
  await db.query(`select set_config('chapchap.repair_username', $1, false)`, [
    'stranded',
  ])

  try {
    await db.exec(repairSql)
  } catch (error) {
    record(
      'repair: script runs',
      false,
      String(error?.message || error).split('\n')[0],
    )
    return
  }
  record('repair: script runs', true)

  const profile = (
    await db.query(
      `select handle, school_id from public.chapchap_profiles where id = $1`,
      [userId],
    )
  ).rows[0]
  record(
    'repair: profile created with the school suffix',
    Boolean(profile) && profile.handle === 'stranded.naalyass.ug',
    profile ? profile.handle : 'no profile row',
  )
  record(
    'repair: profile points at the right school',
    profile?.school_id === schoolId,
    String(profile?.school_id),
  )

  // Second run must be a no-op, not a duplicate-key crash.
  let rerunFailed = false
  try {
    await db.exec(repairSql)
  } catch {
    rerunFailed = true
  }
  const count = (
    await db.query(
      `select count(*)::int as n from public.chapchap_profiles where id = $1`,
      [userId],
    )
  ).rows[0].n
  record(
    'repair: re-running is a no-op',
    !rerunFailed && count === 1,
    `${count} row(s)`,
  )

  // And the repaired account can read itself, which is the whole point.
  await db.exec(`
    set role authenticated;
    select set_config('request.jwt.claim.sub', '${userId}', false);
  `)
  try {
    const own = (
      await db.query(
        `select handle from public.chapchap_profiles where id = $1`,
        [userId],
      )
    ).rows
    record('repair: repaired user reads their own profile', own.length === 1)
  } catch (error) {
    record(
      'repair: repaired user reads their own profile',
      false,
      String(error?.message || error).split('\n')[0],
    )
  } finally {
    await db.exec(
      `reset role; select set_config('request.jwt.claim.sub', '', false);`,
    )
  }
}

function runTestFile(file) {
  return new Promise(resolveResult => {
    const child = spawn(process.execPath, [file], {
      cwd: root,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => (out += d))
    child.on('close', code => resolveResult({code, out}))
  })
}

const db = new PGlite()
let allGood = true
try {
  const migrated = await applyMigrations(db)
  if (!migrated) {
    allGood = false
  } else {
    await checkSignupTrigger(db)
    const schoolId = (
      await db.query(
        `select id from public.chapchap_schools where name = 'Naalya SS Namugongo'`,
      )
    ).rows[0]?.id
    if (schoolId) await checkRepairScript(db, schoolId)
  }
} finally {
  await db.close()
}

// 019 runs on its own databases: it is a repair migration, so it has to be
// proven from each starting state rather than only from a clean one.
try {
  await checkIdempotentCoreLoop()
} catch (error) {
  record(
    '019 idempotency scenarios',
    false,
    String(error?.message || error).split('\n')[0],
  )
}

if (results.some(r => !r.ok)) allGood = false

const testFiles = (await readdir(testsDir))
  .filter(f => f.endsWith('.test.mjs'))
  .sort()

for (const file of testFiles) {
  const {code, out} = await runTestFile(join(testsDir, file))
  record(
    `supabase/tests/${file}`,
    code === 0,
    code === 0 ? '' : out.trim().split('\n').slice(-1)[0],
  )
  if (code !== 0) allGood = false
}

const failed = results.filter(r => !r.ok)
console.log('')
console.log(
  `${results.length - failed.length}/${results.length} checks passed` +
    (failed.length ? `, ${failed.length} failed` : ''),
)
for (const f of failed) console.log(`  FAILED: ${f.name} — ${f.detail}`)
process.exit(allGood ? 0 : 1)
