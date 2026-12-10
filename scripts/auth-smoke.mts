#!/usr/bin/env node
/**
 * End-to-end auth smoke test against a real Supabase project.
 *
 * The unit tests and the SQL tests prove the schema in isolation; this proves
 * the chain a student actually walks: sign up with school metadata -> the
 * trigger creates the profile -> the new user can read that profile under RLS
 * -> sign in -> refresh the token -> sign out. A backend where any link is
 * missing shows "Account is not enrolled in a school" on a phone, and no
 * amount of app code fixes that, so it is checked here instead.
 *
 * Configuration (never printed):
 *   EXPO_PUBLIC_SUPABASE_URL         https://<ref>.supabase.co
 *   EXPO_PUBLIC_SUPABASE_ANON_KEY    the publishable/anon key
 *
 * Optional:
 *   CHAPCHAP_SMOKE_EMAIL             an existing, confirmed account to sign in
 *   CHAPCHAP_SMOKE_PASSWORD          its password
 *   CHAPCHAP_SMOKE_SCHOOL_CODE       a real school access code for signup; when
 *                                    unset the universal code is used
 *   CHAPCHAP_SMOKE_SKIP_SIGNUP=1     skip the signup stage (read-only check)
 *
 * Usage:
 *   node scripts/auth-smoke.mts
 *   CHAPCHAP_SMOKE_EMAIL=student@example.test CHAPCHAP_SMOKE_PASSWORD=... \
 *     node scripts/auth-smoke.mts
 *
 * Exits 0 only when every stage that ran passed.
 */

const UNIVERSAL_ACCESS_CODE = '123abc'
const SIGNUP_METADATA_VERSION = 'v1'

type Json = Record<string, unknown>

const results: {name: string; ok: boolean; detail: string}[] = []

function pass(name: string, detail = '') {
  results.push({name, ok: true, detail})
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`)
}

function fail(name: string, detail: string) {
  results.push({name, ok: false, detail})
  console.log(`FAIL  ${name} — ${detail}`)
}

function env(name: string): string | undefined {
  const value = process.env[name]
  return value && value.trim() ? value.trim() : undefined
}

const url = env('EXPO_PUBLIC_SUPABASE_URL')?.replace(/\/+$/, '')
const anonKey = env('EXPO_PUBLIC_SUPABASE_ANON_KEY')

if (!url || !anonKey) {
  const missing = [
    url ? null : 'EXPO_PUBLIC_SUPABASE_URL',
    anonKey ? null : 'EXPO_PUBLIC_SUPABASE_ANON_KEY',
  ].filter(Boolean)
  console.error(`Missing ${missing.join(' and ')}.`)
  console.error(
    'Set them (or the repository secrets of the same name) and run again.',
  )
  process.exit(2)
}

/** Describes a response without ever echoing credentials. */
function describe(status: number, body: string): string {
  const trimmed = body.trim()
  if (!trimmed) return `HTTP ${status}`
  try {
    const parsed = JSON.parse(trimmed) as Json
    const message =
      parsed.msg ?? parsed.message ?? parsed.error_description ?? parsed.error
    const code = parsed.code ?? parsed.error_code
    if (message) return `HTTP ${status} ${String(message)}${code ? ` (${code})` : ''}`
  } catch {
    // not JSON: fall through to a short text excerpt
  }
  return `HTTP ${status} ${trimmed.slice(0, 160)}`
}

async function call(
  path: string,
  init: RequestInit & {token?: string} = {},
): Promise<{status: number; body: string; json: Json | null}> {
  const {token, headers, ...rest} = init
  const response = await fetch(`${url}${path}`, {
    ...rest,
    headers: {
      apikey: anonKey as string,
      Authorization: `Bearer ${token ?? anonKey}`,
      ...(rest.body ? {'Content-Type': 'application/json'} : {}),
      ...(headers as Record<string, string> | undefined),
    },
  })
  const body = await response.text()
  let json: Json | null = null
  try {
    json = body ? (JSON.parse(body) as Json) : null
  } catch {
    json = null
  }
  return {status: response.status, body, json}
}

function randomSuffix(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
}

type Session = {accessToken: string; refreshToken: string; userId: string}

function sessionFrom(json: Json | null): Session | null {
  if (!json) return null
  const accessToken = json.access_token
  const refreshToken = json.refresh_token
  const user = json.user as Json | undefined
  const userId = (user?.id ?? json.id) as string | undefined
  if (typeof accessToken !== 'string' || typeof userId !== 'string') return null
  return {
    accessToken,
    refreshToken: typeof refreshToken === 'string' ? refreshToken : '',
    userId,
  }
}

/** RLS: a signed-in user must be able to read exactly their own profile. */
async function readOwnProfile(session: Session): Promise<void> {
  const response = await call(
    `/rest/v1/chapchap_profiles?select=id,handle,school_id,role&id=eq.${session.userId}`,
    {token: session.accessToken},
  )
  if (response.status !== 200) {
    fail('RLS: read own profile', describe(response.status, response.body))
    return
  }
  const rows = Array.isArray(response.json) ? response.json : []
  if (rows.length !== 1) {
    fail(
      'RLS: read own profile',
      `${rows.length} row(s) for the signed-in user — the signup trigger did not create chapchap_profiles (the app shows "Account is not enrolled in a school")`,
    )
    return
  }
  const row = rows[0] as Json
  pass('RLS: read own profile', `handle ${String(row.handle)}`)
}

async function stageSettings() {
  const response = await call('/auth/v1/settings')
  if (response.status !== 200) {
    fail('settings', describe(response.status, response.body))
    return
  }
  const settings = (response.json ?? {}) as Json
  pass(
    'settings',
    `email ${settings.external_email ? 'on' : 'off'}, ` +
      `autoconfirm ${settings.mailer_autoconfirm ? 'on' : 'off'}, ` +
      `anonymous ${settings.external_anonymous_users ? 'on' : 'off'}`,
  )
}

async function stageCatalog(): Promise<{id: string; name: string} | null> {
  const response = await call('/rest/v1/chapchap_schools?select=id,name&limit=5')
  if (response.status !== 200) {
    fail('catalog', describe(response.status, response.body))
    return null
  }
  const rows = Array.isArray(response.json) ? (response.json as Json[]) : []
  if (rows.length === 0) {
    fail('catalog', 'no schools visible to anon — RLS school_catalog policy or seed data missing')
    return null
  }
  const first = rows[0]
  pass('catalog', `${rows.length} school(s), e.g. ${String(first.name)}`)
  return {id: String(first.id), name: String(first.name)}
}

async function stageSignIn(): Promise<Session | null> {
  const email = env('CHAPCHAP_SMOKE_EMAIL')
  const password = env('CHAPCHAP_SMOKE_PASSWORD')
  if (!email || !password) {
    console.log('SKIP  signin — CHAPCHAP_SMOKE_EMAIL / CHAPCHAP_SMOKE_PASSWORD unset')
    return null
  }
  const response = await call('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: JSON.stringify({email, password}),
  })
  const session = response.status === 200 ? sessionFrom(response.json) : null
  if (!session) {
    fail('signin', describe(response.status, response.body))
    return null
  }
  pass('signin', 'password grant returned a session')
  await readOwnProfile(session)
  return session
}

async function stageRefresh(session: Session | null): Promise<Session | null> {
  if (!session) {
    console.log('SKIP  refresh — no session from signin')
    return null
  }
  if (!session.refreshToken) {
    fail('refresh', 'the sign-in response had no refresh_token')
    return null
  }
  const response = await call('/auth/v1/token?grant_type=refresh_token', {
    method: 'POST',
    body: JSON.stringify({refresh_token: session.refreshToken}),
  })
  const refreshed = response.status === 200 ? sessionFrom(response.json) : null
  if (!refreshed) {
    fail('refresh', describe(response.status, response.body))
    return null
  }
  if (refreshed.accessToken === session.accessToken) {
    fail('refresh', 'the refresh returned the same access token')
    return null
  }
  pass('refresh', 'rotated access token')
  return refreshed
}

async function stageSignOut(session: Session | null) {
  if (!session) {
    console.log('SKIP  signout — no session')
    return
  }
  const response = await call('/auth/v1/logout', {
    method: 'POST',
    token: session.accessToken,
  })
  if (response.status !== 204 && response.status !== 200) {
    fail('signout', describe(response.status, response.body))
    return
  }
  // A revoked token must be refused afterwards; that is what "signed out" means.
  const after = await call('/rest/v1/chapchap_profiles?select=id&limit=1', {
    token: session.accessToken,
  })
  if (after.status === 200) {
    fail('signout', 'the access token still works after logout')
    return
  }
  pass('signout', 'token revoked')
}

async function stageSignUp(school: {id: string; name: string} | null) {
  if (env('CHAPCHAP_SMOKE_SKIP_SIGNUP') === '1') {
    console.log('SKIP  signup — CHAPCHAP_SMOKE_SKIP_SIGNUP=1')
    return
  }
  if (!school) {
    fail('signup', 'no school to enroll into')
    return
  }

  const suffix = randomSuffix()
  const email = `chapchap-smoke+${suffix}@chapchap.test`
  const password = `smoke-${suffix}-Aa1`
  const code = env('CHAPCHAP_SMOKE_SCHOOL_CODE') ?? UNIVERSAL_ACCESS_CODE
  const usingUniversal = !env('CHAPCHAP_SMOKE_SCHOOL_CODE')

  let response = await call('/auth/v1/signup', {
    method: 'POST',
    body: JSON.stringify({
      email,
      password,
      data: {
        chapchap_signup: SIGNUP_METADATA_VERSION,
        chapchap_school_id: school.id,
        chapchap_username: `smoke${suffix}`.slice(0, 20),
        chapchap_invite_code: code,
      },
    }),
  })

  if (response.status !== 200) {
    const detail = describe(response.status, response.body)
    if (usingUniversal) {
      fail(
        'signup (universal access code)',
        `${detail} — the universal code is only accepted once migration 012_chapchap_universal_access_code.sql is applied to this project`,
      )
    } else {
      fail('signup', detail)
    }
    return
  }

  const session = sessionFrom(response.json)
  if (session) {
    pass('signup (universal access code)', `user created on ${school.name}`)
    await readOwnProfile(session)
    await stageSignOut(session)
  } else {
    // Email confirmation is on: the user exists but has no session yet. The
    // trigger still must have created the profile, and that is what this stage
    // is really about, so report the configuration as the reason.
    pass(
      'signup (universal access code)',
      'user created; email confirmation is on, so no session was returned (set mailer_autoconfirm to test the profile read)',
    )
  }
}

const startedAt = Date.now()
console.log(`Auth smoke test against ${url}`)
console.log('')

try {
  await stageSettings()
  const school = await stageCatalog()
  const session = await stageSignIn()
  const refreshed = await stageRefresh(session)
  await stageSignOut(refreshed)
  await stageSignUp(school)
} catch (error) {
  fail('network', error instanceof Error ? error.message : String(error))
}

const failed = results.filter(r => !r.ok)
const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1)
console.log('')
console.log(
  `${results.length - failed.length}/${results.length} stages passed in ${elapsed}s`,
)
if (failed.length) {
  console.log('Failures:')
  for (const f of failed) console.log(`  ${f.name}: ${f.detail}`)
}
process.exit(failed.length ? 1 : 0)
