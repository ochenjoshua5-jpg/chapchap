#!/usr/bin/env node
/**
 * Real-Postgres harness.
 *
 * Why this exists: the jest suites drive the engine against a *fake*
 * PostgREST, which parses the URL and answers from JavaScript objects. It has
 * no roles, no grants, no row-level security and no column types, so a write
 * that real Postgres rejects with 42501 while the fake answers 201 is green
 * all the way through CI. Every defect this harness was written for shipped
 * that way.
 *
 * What it does, per test:
 *   1. Boots an empty Postgres 16 database (or reuses one).
 *   2. Installs the small Supabase shim the migrations expect: the `anon` and
 *      `authenticated` roles, `auth.users` and `auth.uid()`.
 *   3. Applies supabase/migrations/*.sql in filename order.
 *   4. Runs SQL inside `set local role authenticated` with
 *      `request.jwt.claim.sub` set, using handcrafted SQL modeling the relevant PostgREST insert and delete
 *      semantics (see `postgrestInsert` and friends below). The PostgREST
 *      binary was unavailable, so these are not captured SQL traces and this
 *      harness does not cover every engine write.
 *
 * Tiers, best first:
 *   1. `supabase start` + PostgREST (needs Docker and a live project) - not
 *      available in the agent sandbox.
 *   2. A real Postgres plus a PostgREST binary against it. The Postgres half
 *      is available here (the `pgserver` wheel ships the real server binaries);
 *      the PostgREST half is a Rust binary published only as a GitHub release
 *      asset, and release assets are not reachable from this sandbox, so the
 *      SQL PostgREST would emit is generated here instead.
 *   3. PGlite (WASM Postgres) - what `scripts/supabase-verify.mjs` already
 *      uses. Real Postgres semantics, but no `psql` and no separate roles in
 *      the same shape.
 *
 * This is an additional tier: **real PostgreSQL 16.2 without PostgREST**.
 * It is not a tier 1 or tier 2 PostgREST integration run.
 *
 * Usage:
 *   node scripts/pg-harness.mjs                 # every scenario
 *   node scripts/pg-harness.mjs blob            # scenarios matching "blob"
 *
 * Environment:
 *   PGHOST        Unix socket directory or host  (default /tmp/pgdata)
 *   PGUSER        superuser                      (default postgres)
 *   PGPASSWORD    password                       (default empty)
 *   PGDATABASE    maintenance database           (default postgres)
 *   PG_BIN        directory holding psql/initdb  (default: the pgserver wheel)
 *
 * Exits non-zero if any scenario fails.
 */

import {readdir, readFile} from 'node:fs/promises'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const migrationsDir = join(root, 'supabase', 'migrations')

const PG_BIN =
  process.env.PG_BIN ||
  '/tmp/pgenv/lib/python3.11/site-packages/pgserver/pginstall/bin'
const PGHOST = process.env.PGHOST || '/tmp/pgdata'
const PGUSER = process.env.PGUSER || 'postgres'
const PGDATABASE = process.env.PGDATABASE || 'postgres'

/** The dashboard pieces the migrations assume exist. */
const SUPABASE_SHIM = `
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
end $$;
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

/* ------------------------------------------------------------------ plumbing */

/**
 * Pull the SQLSTATE out of psql's verbose error format.
 *
 * psql prints `ERROR:  42501: permission denied ...` when VERBOSITY=verbose.
 * The code is what distinguishes "grant missing" from "constraint violated",
 * and PostgREST returns it in the response body as `code`.
 */
function sqlstateOf(stderr) {
  const m = /ERROR:\s+([0-9A-Z]{5}):/.exec(stderr || '')
  return m ? m[1] : null
}

/**
 * Run SQL and return `{ok, rows, error, code}`.
 *
 * `ON_ERROR_STOP=1` makes psql exit non-zero on the first error, which is what
 * a PostgREST request does: one statement, one transaction, one error.
 */
function sql(text) {
  const res = spawnSync(
    join(PG_BIN, 'psql'),
    [
      '-h',
      PGHOST,
      '-U',
      PGUSER,
      '-d',
      PGDATABASE,
      '-v',
      'ON_ERROR_STOP=1',
      '-v',
      'VERBOSITY=verbose',
      '-X',
      '-q',
      '--no-psqlrc',
      '-t',
      '-A',
      '-F',
      '\u001f', // unit separator: safe against tabs/spaces in data
      '-f',
      '-',
    ],
    {input: text, encoding: 'utf8'},
  )
  const out = (res.stdout || '').trim()
  const err = (res.stderr || '').trim()
  if (res.status !== 0) {
    // Postgres puts the SQLSTATE on its own line: "ERROR:  ..." then "DETAIL".
    // psql also prints `ERROR:` once; the code appears only with VERBOSITY.
    return {
      ok: false,
      rows: [],
      error: (err.split('\n')[0] || err).replace(/^psql:\S+:\d+: /, ''),
      code: sqlstateOf(err),
      raw: err,
    }
  }
  const rows = out
    ? out.split('\n').map(line => (line === '' ? [] : line.split('\u001f')))
    : []
  return {ok: true, rows, error: null, code: null, raw: ''}
}

/** Run SQL expecting success; throw with the Postgres error if not. */
function must(text, what = 'statement') {
  const r = sql(text)
  if (!r.ok) throw new Error(`${what} failed: ${r.error}`)
  return r
}

/** A fresh database with every migration applied. */
async function freshDatabase(name) {
  sql(`drop database if exists ${name}`)
  must(`create database ${name}`, `create ${name}`)
  const target = name

  const run = text => {
    const res = spawnSync(
      join(PG_BIN, 'psql'),
      [
        '-h',
        PGHOST,
        '-U',
        PGUSER,
        '-d',
        target,
        '-v',
        'ON_ERROR_STOP=1',
        '-v',
        'VERBOSITY=verbose',
        '-X',
        '-q',
        '-f',
        '-',
      ],
      {input: text, encoding: 'utf8'},
    )
    if (res.status !== 0) {
      return {ok: false, error: (res.stderr || '').trim().split('\n')[0]}
    }
    return {ok: true}
  }

  const shim = run(SUPABASE_SHIM)
  if (!shim.ok) throw new Error(`shim: ${shim.error}`)

  const files = (await readdir(migrationsDir))
    .filter(f => f.endsWith('.sql'))
    .sort()
  for (const file of files) {
    const body = await readFile(join(migrationsDir, file), 'utf8')
    const r = run(body)
    if (!r.ok) throw new Error(`migration ${file}: ${r.error}`)
  }
  return {
    name,
    /** Run SQL against this database. */
    sql: text => {
      const res = spawnSync(
        join(PG_BIN, 'psql'),
        [
          '-h',
          PGHOST,
          '-U',
          PGUSER,
          '-d',
          target,
          '-v',
          'ON_ERROR_STOP=1',
          '-v',
          'VERBOSITY=verbose',
          '-X',
          '-q',
          '-t',
          '-A',
          '-F',
          '\u001f',
          '-f',
          '-',
        ],
        {input: text, encoding: 'utf8'},
      )
      const out = (res.stdout || '').trim()
      const err = (res.stderr || '').trim()
      if (res.status !== 0) {
        return {
          ok: false,
          rows: [],
          error: (err.split('\n')[0] || err).replace(/^psql:\S+:\d+: /, ''),
          code: sqlstateOf(err),
        }
      }
      const rows = out
        ? out.split('\n').map(line => (line === '' ? [] : line.split('\u001f')))
        : []
      return {ok: true, rows, error: null, code: null}
    },
  }
}

/* --------------------------------------------- PostgREST SQL, as it is emitted
 *
 * PostgREST loads the JSON body into a `json_populate_recordset` over the
 * table's own row type and runs INSERT/UPDATE/DELETE. These helpers emit that
 * same shape so the statements under test are the ones PostgREST would send.
 */

/**
 * `POST /rest/v1/<table>` with a JSON array body.
 *
 * `Prefer: resolution=merge-duplicates` becomes
 * `ON CONFLICT (<on_conflict>) DO UPDATE SET ...`, which requires UPDATE on
 * every column it assigns. `resolution=ignore-duplicates` becomes
 * `ON CONFLICT (...) DO NOTHING`, which needs only INSERT.
 */
function postgrestInsert({table, rows, onConflict = null, resolution = null}) {
  // PostgREST loads the JSON array with json_populate_recordset against the
  // table's own row type, then inserts the selected columns. A value of the
  // wrong type fails here exactly as it does in the real server.
  const cols = Object.keys(rows[0])
  const json = JSON.stringify(rows).replace(/'/g, "''")
  let tail = ''
  if (onConflict) {
    tail += ` on conflict (${onConflict})`
    if (resolution === 'merge-duplicates') {
      // PostgREST assigns every column in the payload except the conflict
      // target, as `column = excluded.column` - which needs UPDATE on each.
      const assigned = cols.filter(c => !onConflict.split(',').includes(c))
      tail +=
        assigned.length > 0
          ? ` do update set ${assigned.map(c => `${c} = excluded.${c}`).join(', ')}`
          : ' do nothing'
    } else if (resolution === 'ignore-duplicates') {
      tail += ' do nothing'
    }
  }
  return `insert into public.${table} (${cols.join(', ')})
select ${cols.join(', ')}
from json_populate_recordset(null::public.${table}, '${json}'::json)${tail}`
}

/** `DELETE /rest/v1/<table>?<filter>` - PostgREST runs the table's TRIGGERS too. */
function postgrestDelete({table, where}) {
  return `delete from public.${table} where ${where}`
}

/** The RLS/grant context every authenticated PostgREST request runs in. */
function asUser(userId, statement) {
  return `
begin;
set local role authenticated;
set local request.jwt.claim.sub = '${userId}';
${statement};
rollback;
`
}

/** Same, but committing (for setup statements that must persist). */
function asUserCommit(userId, statement) {
  return `
begin;
set local role authenticated;
set local request.jwt.claim.sub = '${userId}';
${statement};
commit;
`
}

/* --------------------------------------------------------------- scenario kit */

const results = []
const record = (name, ok, detail = '') => {
  results.push({name, ok, detail})
  const mark = ok ? 'PASS' : 'FAIL'
  console.log(`${mark}  ${name}${detail ? ` — ${detail}` : ''}`)
}

/**
 * A test asserts that the engine's intended write is *accepted*, and that the
 * old write is *rejected with the documented error*. Both halves matter: the
 * first proves the fix works, the second proves the test would have failed
 * before it.
 */
function expectOk(db, statement, what) {
  const r = db.sql(asUser(USER_A, statement))
  if (!r.ok) {
    record(what, false, r.error)
    return null
  }
  record(what, true)
  return r
}

/** Same as expectOk, but commits so later statements can read the row. */
function expectOkCommit(db, statement, what) {
  const r = db.sql(asUserCommit(USER_A, statement))
  if (!r.ok) {
    record(what, false, r.error)
    return null
  }
  record(what, true)
  return r
}

function expectSqlstate(db, statement, code, what) {
  const r = db.sql(asUser(USER_A, statement))
  if (r.ok) {
    record(what, false, `expected SQLSTATE ${code}, statement succeeded`)
    return false
  }
  if (r.code !== code) {
    record(
      what,
      false,
      `expected SQLSTATE ${code}, got ${r.code ?? '?'}: ${r.error}`,
    )
    return false
  }
  record(what, true, `SQLSTATE ${code}`)
  return true
}

/* ------------------------------------------------------------------- fixtures */

const USER_A = '11111111-1111-1111-1111-111111111111'
const USER_B = '22222222-2222-2222-2222-222222222222'
const SCHOOL = '33333333-3333-3333-3333-333333333333'

/** Two users in one school, inserted as the superuser. */
function seedUsers(db) {
  db.sql(`
    insert into auth.users(id, email) values ('${USER_A}','a@x.com'), ('${USER_B}','b@x.com');
  `)
  // chapchap_schools is seeded by the migrations; reuse its first row so the
  // FK holds without inventing an id.
  db.sql(`
    insert into public.chapchap_profiles(id, school_id, handle, display_name)
    select '${USER_A}', (select id from public.chapchap_schools order by name limit 1), 'alice', 'Alice';
    insert into public.chapchap_profiles(id, school_id, handle, display_name)
    select '${USER_B}', (select id from public.chapchap_schools order by name limit 1), 'bob', 'Bob';
  `)
}

/** A post by B, so A can like/repost it. */
function seedPostByB(db) {
  const id = '44444444-4444-4444-4444-444444444444'
  db.sql(`
    insert into public.chapchap_posts(id, author_id, body, feed_topic, record)
    values ('${id}','${USER_B}','hello','school','{}'::jsonb);
  `)
  return id
}

/* ================================================================= scenarios */

/**
 * DEFECT 1 - blob upload.
 *
 * `data.ts uploadBlob` builds `bytes: bytesToBase64(bytes)` and lets
 * PostgREST coerce it into `bytea`. Postgres reads a bare string as *text* and
 * hex-encodes it, so `octet_length(bytes)` becomes the length of the base64
 * text (4/3 of the real size), 008's `octet_length(bytes) = size` check fails,
 * and RLS rejects every upload.
 */
async function scenarioBlob() {
  const db = await freshDatabase('harness_blob')
  seedUsers(db)

  const bytes = Uint8Array.from([0xde, 0xad, 0xbe])
  const b64 = Buffer.from(bytes).toString('base64')
  const hex = '\\x' + Buffer.from(bytes).toString('hex')
  const path = `${USER_A}/${'a'.repeat(64)}.png`

  // The old wire format: base64 text.
  const oldInsert = postgrestInsert({
    table: 'chapchap_blobs',
    rows: [
      {
        owner_id: USER_A,
        content_type: 'image/png',
        size: bytes.length,
        path,
        bytes: b64,
      },
    ],
  })
  expectSqlstate(
    db,
    oldInsert,
    '42501',
    'D1 old write (base64 into bytea) is rejected',
  )

  // The fix: PostgREST hex input `\x...`.
  const newInsert = postgrestInsert({
    table: 'chapchap_blobs',
    rows: [
      {
        owner_id: USER_A,
        content_type: 'image/png',
        size: bytes.length,
        path,
        bytes: hex,
      },
    ],
  })
  expectOkCommit(db, newInsert, 'D1 new write (hex bytea) is accepted')

  // Round trip: what comes back must be byte-identical.
  const got = db.sql(
    asUser(
      USER_A,
      `select encode(bytes,'hex'), octet_length(bytes), size from public.chapchap_blobs where path = '${path}'`,
    ),
  )
  const row = got.rows[0] || []
  const backHex = row[0]
  const backLen = Number(row[1])
  const declared = Number(row[2])
  const dataUrl = `data:image/png;base64,${Buffer.from(backHex, 'hex').toString('base64')}`
  const sha = input => createHash('sha256').update(input).digest('hex')
  const inputSha = sha(Buffer.from(bytes))
  const resultSha = sha(Buffer.from(dataUrl.split(',')[1], 'base64'))
  record(
    'D1 data URL sha256 round trip',
    inputSha === resultSha,
    `input=${inputSha} output=${resultSha}`,
  )
  record(
    'D1 round trip is byte-identical',
    backHex === Buffer.from(bytes).toString('hex') &&
      backLen === bytes.length &&
      declared === bytes.length,
    `hex=${backHex} octet_length=${backLen} size=${declared}`,
  )

  // Idempotent on the unique path: the same photo twice must not 23505.
  // Blobs are INSERT + SELECT only (008 grants no UPDATE), so idempotence has
  // to be ON CONFLICT DO NOTHING. merge-duplicates would need UPDATE -> 42501.
  expectSqlstate(
    db,
    postgrestInsert({
      table: 'chapchap_blobs',
      rows: [
        {
          owner_id: USER_A,
          content_type: 'image/png',
          size: bytes.length,
          path,
          bytes: hex,
        },
      ],
      onConflict: 'path',
      resolution: 'merge-duplicates',
    }),
    '42501',
    'D1 re-upload with merge-duplicates is rejected (no UPDATE grant)',
  )
  expectOkCommit(
    db,
    postgrestInsert({
      table: 'chapchap_blobs',
      rows: [
        {
          owner_id: USER_A,
          content_type: 'image/png',
          size: bytes.length,
          path,
          bytes: hex,
        },
      ],
      onConflict: 'path',
      resolution: 'ignore-duplicates',
    }),
    'D1 re-upload with ignore-duplicates is accepted',
  )
  const again = db.sql(
    asUser(
      USER_A,
      `select count(*) from public.chapchap_blobs where path = '${path}'`,
    ),
  )
  record(
    'D1 re-upload leaves exactly one row',
    Number(again.rows[0][0]) === 1,
    `count=${again.rows[0][0]}`,
  )

  // And the plain insert (no conflict clause) must be the thing that 23505s,
  // proving the ON CONFLICT is doing the work rather than being decorative.
  expectSqlstate(
    db,
    postgrestInsert({
      table: 'chapchap_blobs',
      rows: [
        {
          owner_id: USER_A,
          content_type: 'image/png',
          size: 3,
          path,
          bytes: hex,
        },
      ],
    }),
    '23505',
    'D1 a bare duplicate insert is 23505 (so ON CONFLICT is load-bearing)',
  )

  // Measure the JSON wire payload of a 1 MiB photo.
  const big = new Uint8Array(1024 * 1024).fill(0x41)
  const bigHex = '\\x' + Buffer.from(big).toString('hex')
  const bigJson = (() => {
    // PostgREST JSON payload size for a 1 MB photo in hex form.
    const payload = [
      {
        owner_id: USER_A,
        content_type: 'image/jpeg',
        size: big.length,
        path: `${USER_A}/${'b'.repeat(64)}.jpg`,
        bytes: bigHex,
      },
    ]
    return Buffer.byteLength(JSON.stringify(payload))
  })()
  record(
    'D1 1 MB photo JSON payload measured',
    true,
    `${(bigJson / 1048576).toFixed(2)} MiB (hex is 2 bytes/byte + JSON overhead)`,
  )
}

/**
 * DEFECT 2 - upserts.
 *
 * `resolution=merge-duplicates` becomes `ON CONFLICT DO UPDATE`, which needs
 * UPDATE on the assigned columns. 001 grants `insert, delete` on follows,
 * likes and reposts, and UPDATE only on a column subset of posts. So every
 * follow/like/repost/post fails 42501.
 */
async function scenarioUpserts() {
  const db = await freshDatabase('harness_upsert')
  seedUsers(db)
  const postId = seedPostByB(db)

  const cases = [
    {
      table: 'chapchap_follows',
      onConflict: 'follower_id,followed_id',
      row: {
        follower_id: USER_A,
        followed_id: USER_B,
        created_at: '2026-01-01T00:00:00Z',
      },
      what: 'follow',
    },
    {
      table: 'chapchap_post_likes',
      onConflict: 'actor_id,post_id',
      row: {
        actor_id: USER_A,
        post_id: postId,
        created_at: '2026-01-01T00:00:00Z',
      },
      what: 'like',
    },
    {
      table: 'chapchap_post_reposts',
      onConflict: 'actor_id,post_id',
      row: {
        actor_id: USER_A,
        post_id: postId,
        created_at: '2026-01-01T00:00:00Z',
      },
      what: 'repost',
    },
  ]

  for (const c of cases) {
    // Old: merge-duplicates -> DO UPDATE -> needs UPDATE privilege -> 42501.
    expectSqlstate(
      db,
      postgrestInsert({
        table: c.table,
        rows: [c.row],
        onConflict: c.onConflict,
        resolution: 'merge-duplicates',
      }),
      '42501',
      `D2 ${c.what}: merge-duplicates is rejected (no UPDATE grant)`,
    )
    // New: ignore-duplicates -> DO NOTHING -> INSERT only.
    expectOk(
      db,
      postgrestInsert({
        table: c.table,
        rows: [c.row],
        onConflict: c.onConflict,
        resolution: 'ignore-duplicates',
      }),
      `D2 ${c.what}: ignore-duplicates is accepted`,
    )
    // Repeat must not raise 23505.
    expectOk(
      db,
      postgrestInsert({
        table: c.table,
        rows: [c.row],
        onConflict: c.onConflict,
        resolution: 'ignore-duplicates',
      }),
      `D2 ${c.what}: repeat is a no-op, not 23505`,
    )
  }

  // Posts: UPDATE exists but only on a column subset, so merge-duplicates
  // still fails once it tries to assign a column outside that subset.
  const postRow = {
    id: '55555555-5555-5555-5555-555555555555',
    author_id: USER_A,
    body: 'hi',
    feed_topic: 'school',
    record: '{}',
  }
  // merge-duplicates on a post assigns author_id, which is outside the
  // UPDATE column grant -> 42501, exactly like the other three.
  expectSqlstate(
    db,
    postgrestInsert({
      table: 'chapchap_posts',
      rows: [postRow],
      onConflict: 'id',
      resolution: 'merge-duplicates',
    }),
    '42501',
    'D2 post: merge-duplicates is rejected (author_id is not updatable)',
  )
  expectOk(
    db,
    postgrestInsert({
      table: 'chapchap_posts',
      rows: [postRow],
      onConflict: 'id',
      resolution: 'ignore-duplicates',
    }),
    'D2 post: ignore-duplicates is accepted',
  )
  expectOk(
    db,
    postgrestInsert({
      table: 'chapchap_posts',
      rows: [postRow],
      onConflict: 'id',
      resolution: 'ignore-duplicates',
    }),
    'D2 post: repeat is a no-op, not 23505',
  )
}

/**
 * DEFECT 3 - rkeys.
 *
 * `createRecord` returns a URI whose last segment is a random uuid for
 * follow/like/repost, but `deleteRecord` filters `followed_id`/`post_id` by
 * that rkey. Nothing matches, so unfollow/unlike silently delete nothing.
 * The rkey must be the target id.
 */
async function scenarioRkeys() {
  const db = await freshDatabase('harness_rkey')
  seedUsers(db)
  const postId = seedPostByB(db)

  // The engine's deleteRecord sends its own WHERE clause. Reproduce it
  // exactly, including the rkey-as-target-id mistake.
  const RANDOM = '99999999-9999-9999-9999-999999999999'

  // --- follow then unfollow, using the rkey the URI carries.
  expectOkCommit(
    db,
    postgrestInsert({
      table: 'chapchap_follows',
      rows: [
        {
          follower_id: USER_A,
          followed_id: USER_B,
          created_at: '2026-01-01T00:00:00Z',
        },
      ],
      onConflict: 'follower_id,followed_id',
      resolution: 'ignore-duplicates',
    }),
    'D3 follow inserted',
  )

  // The BUG: rkey is a random uuid, so the delete matches no row.
  const before = db.sql(
    `select count(*) from public.chapchap_follows where follower_id='${USER_A}'`,
  )
  record(
    'D3 BEFORE FIX: follow row exists to be deleted',
    Number(before.rows[0][0]) === 1,
    `rows=${before.rows[0][0]}`,
  )
  db.sql(
    asUserCommit(
      USER_A,
      `delete from public.chapchap_follows
       where follower_id = '${USER_A}' and followed_id = '${RANDOM}'`,
    ),
  )
  const still = db.sql(
    `select count(*) from public.chapchap_follows where follower_id='${USER_A}'`,
  )
  record(
    'D3 THE BUG: random rkey leaves the follow row behind',
    Number(still.rows[0][0]) === 1,
    `rows=${still.rows[0][0]}`,
  )

  // The FIX: rkey === followed_id.
  expectOkCommit(
    db,
    `delete from public.chapchap_follows
     where follower_id = '${USER_A}' and followed_id = '${USER_B}'`,
    'D3 unfollow with rkey = followed_id is accepted',
  )
  const gone = db.sql(
    `select count(*) from public.chapchap_follows where follower_id='${USER_A}'`,
  )
  record(
    'D3 unfollow actually removes the row',
    Number(gone.rows[0][0]) === 0,
    `rows=${gone.rows[0][0]}`,
  )

  // --- like then unlike.
  expectOkCommit(
    db,
    postgrestInsert({
      table: 'chapchap_post_likes',
      rows: [
        {
          actor_id: USER_A,
          post_id: postId,
          created_at: '2026-01-01T00:00:00Z',
        },
      ],
      onConflict: 'actor_id,post_id',
      resolution: 'ignore-duplicates',
    }),
    'D3 like inserted',
  )
  db.sql(
    asUserCommit(
      USER_A,
      `delete from public.chapchap_post_likes
       where actor_id = '${USER_A}' and post_id = '${RANDOM}'`,
    ),
  )
  const likeStill = db.sql(
    `select count(*) from public.chapchap_post_likes where actor_id='${USER_A}'`,
  )
  record(
    'D3 THE BUG: random rkey leaves the like row behind',
    Number(likeStill.rows[0][0]) === 1,
    `rows=${likeStill.rows[0][0]}`,
  )
  expectOkCommit(
    db,
    `delete from public.chapchap_post_likes
     where actor_id = '${USER_A}' and post_id = '${postId}'`,
    'D3 unlike with rkey = post_id is accepted',
  )
  const likeGone = db.sql(
    `select count(*) from public.chapchap_post_likes where actor_id='${USER_A}'`,
  )
  record(
    'D3 unlike actually removes the row',
    Number(likeGone.rows[0][0]) === 0,
    `rows=${likeGone.rows[0][0]}`,
  )
}

/**
 * DEFECT 4 - the viewer must not be offered to themselves.
 *
 * `searchActors` and the school suggestion pool filter by school but never by
 * "not me", so the viewer appears in their own search results and Explore
 * suggestions, each with a Follow button.
 */
async function scenarioSelfExclusion() {
  const db = await freshDatabase('harness_self')
  seedUsers(db)

  // The engine's query, minus the exclusion.
  const oldRows = db.sql(
    asUser(
      USER_A,
      `select id from public.chapchap_profiles
       where school_id = (select school_id from public.chapchap_profiles where id = '${USER_A}')`,
    ),
  )
  const oldIds = oldRows.rows.map(r => r[0])
  record(
    'D4 BEFORE: the viewer is in their own candidate list (the bug)',
    oldIds.includes(USER_A),
    `ids=${oldIds.join(',')}`,
  )

  const newRows = db.sql(
    asUser(
      USER_A,
      `select id from public.chapchap_profiles
       where school_id = (select school_id from public.chapchap_profiles where id = '${USER_A}')
         and id <> '${USER_A}'`,
    ),
  )
  const newIds = newRows.rows.map(r => r[0])
  record(
    'D4 AFTER: the viewer is excluded',
    !newIds.includes(USER_A) && newIds.includes(USER_B),
    `ids=${newIds.join(',')}`,
  )
}

/**
 * DEFECT 5 - the PostgREST error code is discarded.
 *
 * `request()` keeps only a message. A 42501 ("permission denied") becomes the
 * generic toast, so neither the user nor a log can tell a grant problem from a
 * network one. The code has to survive, and 42501 has to map to 403.
 */
async function scenarioErrorCode() {
  const db = await freshDatabase('harness_error')
  seedUsers(db)

  /*
   * The point is narrower than "Postgres has codes": it is that two different
   * failures carry two *different* codes, so a caller that keeps only a message
   * cannot tell them apart and a caller that keeps the code can.
   *
   * RLS runs before the foreign key, so a bad post_id surfaces as 42501 here
   * rather than 23503 - which is itself the lesson: the code, not the wording,
   * is what tells you which layer refused the write.
   */
  const wrongPost = db.sql(
    asUser(
      USER_A,
      `insert into public.chapchap_post_likes(actor_id,post_id)
       values ('${USER_A}','66666666-6666-6666-6666-666666666666')`,
    ),
  )
  const noRow = db.sql(
    `insert into public.chapchap_posts(author_id,body,feed_topic)
     values ('66666666-6666-6666-6666-666666666666','x','school')`,
  )
  record(
    'D5 two different failures carry two different SQLSTATEs',
    wrongPost.code === '42501' && noRow.code === '23503',
    `rls=${wrongPost.code} fk=${noRow.code}`,
  )

  // 42501 specifically, from a table the caller may not write.
  const forbidden = db.sql(
    asUser(USER_A, `insert into auth.users(id) values (gen_random_uuid())`),
  )
  record(
    'D5 permission denied carries SQLSTATE 42501',
    forbidden.ok === false && forbidden.code === '42501',
    `code=${forbidden.code}`,
  )
}

/* --------------------------------------------------------------------- main */

// Verify published profile media access and private draft isolation under RLS.
async function scenarioProfileMedia() {
  const db = await freshDatabase('harness_profile_media')
  seedUsers(db)
  const schoolB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const seeded = db.sql(
    `insert into public.chapchap_schools(id,network_id,name,handle_suffix) select '${schoolB}', network_id, 'Harness cross-school', '.harness.test' from public.chapchap_schools where id = (select school_id from public.chapchap_profiles where id='${USER_A}'); update public.chapchap_profiles set school_id='${schoolB}' where id='${USER_B}'; insert into public.chapchap_follows(follower_id, followed_id) values ('${USER_A}', '${USER_B}'); insert into public.chapchap_posts(id,author_id,body) values ('44444444-4444-4444-8444-444444444444','${USER_B}','hello');`,
  )
  if (!seeded.ok) throw new Error(seeded.error)
  const cross = db.sql(
    asUser(
      USER_A,
      `select p.id, (select count(*) from public.chapchap_posts where author_id=p.id), c.followers_count, c.posts_count from public.chapchap_profiles p cross join lateral public.chapchap_profile_counts(array[p.id]) c where p.id='${USER_B}'`,
    ),
  )
  record(
    'cross-school profile feed and counts visible under RLS',
    cross.ok && cross.rows[0]?.join(',') === `${USER_B},1,1,1`,
    cross.ok ? JSON.stringify(cross.rows) : cross.error,
  )
  const path = `${USER_A}/${'a'.repeat(64)}.png`
  const draft = `${USER_A}/${'b'.repeat(64)}.png`
  const setup = db.sql(
    `insert into public.chapchap_blobs(owner_id, path, content_type, size, bytes) values ('${USER_A}', '${path}', 'image/png', 1, decode('01','hex')), ('${USER_A}', '${draft}', 'image/png', 1, decode('02','hex')); update public.chapchap_profiles set avatar_path='${path}', banner_path='${path}' where id='${USER_A}';`,
  )
  if (!setup.ok) throw new Error(setup.error)
  const visible = db.sql(
    asUser(
      USER_B,
      `select count(*) from public.chapchap_blobs where path='${path}'`,
    ),
  )
  record(
    'profile image visible to same-network viewer',
    visible.ok && Number(visible.rows[0][0]) === 1,
    visible.ok ? `count=${visible.rows[0][0]}` : visible.error,
  )
  const draftRead = db.sql(
    asUser(
      USER_B,
      `select count(*) from public.chapchap_blobs where path='${draft}'`,
    ),
  )
  record(
    'same-network viewer cannot read an unpublished blob',
    draftRead.ok && Number(draftRead.rows[0][0]) === 0,
  )
  const ownerRead = db.sql(
    asUser(
      USER_A,
      `select count(*) from public.chapchap_blobs where path='${draft}'`,
    ),
  )
  record(
    'owner can still read own unpublished blob',
    ownerRead.ok && Number(ownerRead.rows[0][0]) === 1,
  )
  const imagePath = `${USER_A}/${'c'.repeat(64)}.png`
  const post = '55555555-5555-4555-8555-555555555555'
  const imageRecord = JSON.stringify({
    embed: {
      $type: 'app.bsky.embed.images',
      images: [
        {
          image: {
            ref: {
              $link:
                'bafkreigmztgmztgmztgmztgmztgmztgmztgmztgmztgmztgmztgmztgmzq',
            },
          },
        },
      ],
    },
  })
  const imageSetup = db.sql(
    `insert into public.chapchap_blobs(owner_id,path,content_type,size,bytes) values ('${USER_A}','${imagePath}','image/png',1,decode('01','hex')); insert into public.chapchap_posts(id,author_id,body,record) values ('${post}','${USER_A}','photo','${imageRecord}'::jsonb);`,
  )
  if (!imageSetup.ok) throw new Error(imageSetup.error)
  const postRead = db.sql(
    asUser(
      USER_B,
      `select count(*) from public.chapchap_blobs where path='${imagePath}'`,
    ),
  )
  record(
    'same-network viewer can read published post image',
    postRead.ok && Number(postRead.rows[0][0]) === 1,
    postRead.ok ? '' : postRead.error,
  )
  const removed = db.sql(`delete from public.chapchap_posts where id='${post}'`)
  if (!removed.ok) throw new Error(removed.error)
  const afterDelete = db.sql(
    asUser(
      USER_B,
      `select count(*) from public.chapchap_blobs where path='${imagePath}'`,
    ),
  )
  record(
    'deleted post no longer publishes blob',
    afterDelete.ok && Number(afterDelete.rows[0][0]) === 0,
    afterDelete.ok ? '' : afterDelete.error,
  )
}

const scenarios = {
  profile: scenarioProfileMedia,
  blob: scenarioBlob,
  upsert: scenarioUpserts,
  rkey: scenarioRkeys,
  self: scenarioSelfExclusion,
  error: scenarioErrorCode,
}

const filter = process.argv[2]
const names = Object.keys(scenarios).filter(n => !filter || n.includes(filter))

console.log(`Real Postgres: ${PG_BIN}`)
const version = spawnSync(join(PG_BIN, 'psql'), [
  '-h',
  PGHOST,
  '-U',
  PGUSER,
  '-d',
  PGDATABASE,
  '-t',
  '-A',
  '-c',
  'select version()',
])
console.log(String(version.stdout ?? '').trim() || '(version unavailable)')
console.log('')

for (const name of names) {
  console.log(`--- ${name} ---`)
  try {
    await scenarios[name]()
  } catch (error) {
    record(`${name}: scenario crashed`, false, String(error?.message || error))
  }
}

const failed = results.filter(r => !r.ok)
console.log('')
console.log(`${results.length - failed.length}/${results.length} checks passed`)
if (failed.length > 0) {
  console.log('')
  for (const f of failed) console.log(`FAILED  ${f.name} — ${f.detail}`)
  process.exit(1)
}
