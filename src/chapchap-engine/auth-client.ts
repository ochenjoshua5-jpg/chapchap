import {
  ACCESS_CODE_REJECTED_MESSAGE,
  normalizeAccessCode,
} from '#/lib/accessCode'
import {assertSupabaseConfig} from '#/lib/supabaseConfig'
import {describeAuthFailure, didForUser, NETWORK_ERROR_MESSAGE} from './auth'
import {GUEST_HANDLE} from './guest'

export type ChapchapSchool = {id: string; name: string; handle_suffix: string}
export type ChapchapSession = {
  accessToken: string
  refreshToken: string
  email: string
  handle: string
  did: string
  emailConfirmed: boolean
}

type AuthUser = {
  id: string
  email?: string
  email_confirmed_at?: string
  /** GoTrue marks anonymous (guest) users; they never have a profile row. */
  is_anonymous?: boolean
}
type AuthTokens = {
  access_token?: string
  refresh_token?: string
  user?: AuthUser
}

function config() {
  const {url, anonKey} = assertSupabaseConfig()
  const origin = new URL(url).origin
  return {origin, anonKey}
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  token?: string,
): Promise<T> {
  const {origin, anonKey} = config()
  const headers = new Headers(init.headers)
  headers.set('apikey', anonKey)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  else headers.set('Authorization', `Bearer ${anonKey}`)
  if (init.body && !headers.has('Content-Type'))
    headers.set('Content-Type', 'application/json')
  let res: Response
  try {
    res = await fetch(`${origin}${path}`, {...init, headers})
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    throw new Error(NETWORK_ERROR_MESSAGE)
  }
  if (!res.ok) {
    // Same wording as the auth router so both paths read the same to students.
    const body = await res.json().catch(() => ({}))
    throw new Error(describeAuthFailure(res.status, body).message)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export async function listSchools(): Promise<ChapchapSchool[]> {
  return request<ChapchapSchool[]>(
    '/rest/v1/chapchap_schools?select=id%2Cname%2Chandle_suffix&order=name.asc',
  )
}

function profilePath(id: string): string {
  return `/rest/v1/chapchap_profiles?select=id%2Chandle%2Cschool_id%2Crole&id=eq.${encodeURIComponent(id)}&limit=1`
}

function profileByHandlePath(handle: string): string {
  return `/rest/v1/chapchap_profiles?select=id%2Chandle%2Cschool_id%2Crole&handle=eq.${encodeURIComponent(handle)}&limit=1`
}

function requireTokens(result: AuthTokens): {
  accessToken: string
  refreshToken: string
} {
  if (!result.access_token || !result.refresh_token || !result.user?.id) {
    throw new Error('Malformed Supabase auth response')
  }
  return {accessToken: result.access_token, refreshToken: result.refresh_token}
}

/**
 * Build a session from a pair of tokens.
 *
 * Guests are anonymous GoTrue users with no profile row: their read access comes
 * from a `chapchap_guest_grants` row, not an enrollment. They resolve to the
 * fixed guest handle and their own derived DID so every guest session for the
 * same anonymous user is stable across reloads. A profile is still required for
 * every other account, so an unenrolled password user keeps failing here.
 */
async function sessionFromTokens(
  accessToken: string,
  refreshToken: string,
): Promise<ChapchapSession> {
  const user = await request<AuthUser>('/auth/v1/user', {}, accessToken)
  if (!user?.id) throw new Error('Unable to load session profile')
  if (user.is_anonymous) {
    return {
      accessToken,
      refreshToken,
      email: user.email ?? '',
      handle: GUEST_HANDLE,
      did: didForUser(user.id),
      emailConfirmed: false,
    }
  }
  const profiles = await request<{id: string; handle: string}[]>(
    profilePath(user.id),
    {},
    accessToken,
  )
  const profile = profiles[0]
  if (!profile) throw new Error('Account is not enrolled in a school')
  return {
    accessToken,
    refreshToken,
    email: user.email ?? '',
    handle: profile.handle,
    did: didForUser(profile.id),
    emailConfirmed: Boolean(user.email_confirmed_at),
  }
}

/**
 * Create an anonymous GoTrue user, the same way `supabase.auth.signInAnonymously`
 * does: a signup with an empty body. The project must have anonymous sign-ins
 * enabled. Guests get no profile; `chapchap_guest_redeem` is what scopes them to
 * a school network.
 */
async function createAnonymousUser(): Promise<{
  accessToken: string
  refreshToken: string
  userId: string
}> {
  const {anonKey} = config()
  let result: AuthTokens
  try {
    result = await request<AuthTokens>('/auth/v1/signup', {
      method: 'POST',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    })
  } catch (error) {
    if (error instanceof Error && /anonymous/i.test(error.message)) {
      throw new Error(
        'Guest access is not available right now. Sign in or create an account.',
      )
    }
    throw error
  }
  if (!result.user?.is_anonymous) {
    // Anonymous sign-ins are disabled project-wide, or a stray account was
    // created with an email: either way this is not a guest session.
    throw new Error(
      'Guest access is not available right now. Sign in or create an account.',
    )
  }
  const {accessToken, refreshToken} = requireTokens(result)
  return {accessToken, refreshToken, userId: result.user.id}
}

/** Best-effort revoke of an anonymous user we decided not to keep. */
async function discardAnonymousSession(accessToken: string): Promise<void> {
  try {
    await signOut(accessToken)
  } catch {
    // The grant was never issued, so a failed logout only leaves an empty
    // anonymous user behind; it can read nothing and must not mask the reason
    // the guest was turned away.
  }
}

/**
 * Redeem a school access code for a guest grant.
 *
 * The database decides whether the code is valid. Since migration 010 a
 * rejected code is not an error but an empty result: the RPC has to keep the
 * failure row it just recorded, and an exception would roll it back. A lockout
 * still arrives as an error, already mapped to student-facing wording by
 * `describeAuthFailure` (the failure path below re-applies the older wording
 * for an invalid code, which is what a database without 010 raises).
 */
async function redeemGuestGrant(
  accessToken: string,
  schoolId: string,
  code: string,
): Promise<void> {
  try {
    const granted = await request<unknown>(
      '/rest/v1/rpc/chapchap_guest_redeem',
      {
        method: 'POST',
        // The grant table stores sha256(lowercase code), so the code has to be
        // normalised exactly here, on the way out.
        body: JSON.stringify({
          p_school: schoolId,
          p_code: normalizeAccessCode(code),
        }),
      },
      accessToken,
    )
    // The RPC returns one grant when the code is accepted, nothing when it is
    // not. An empty result is the rejection.
    if (!Array.isArray(granted) || granted.length === 0) {
      throw new Error(ACCESS_CODE_REJECTED_MESSAGE)
    }
  } catch (error) {
    if (error instanceof Error && /access code/i.test(error.message)) {
      throw new Error(ACCESS_CODE_REJECTED_MESSAGE)
    }
    throw error
  }
}

/**
 * Sign in as a read-only guest of one school.
 *
 * The anonymous user is discarded when the code is rejected, so a wrong code
 * never leaves the app holding tokens that could browse the school network.
 */
export async function signInAsGuest(params: {
  schoolId: string
  code: string
}): Promise<ChapchapSession> {
  const {accessToken, refreshToken} = await createAnonymousUser()
  try {
    await redeemGuestGrant(accessToken, params.schoolId, params.code)
  } catch (error) {
    await discardAnonymousSession(accessToken)
    throw error
  }
  return sessionFromTokens(accessToken, refreshToken)
}

/**
 * GoTrue answers a signup with no session when the project requires email
 * confirmation. That is not a failure, so it gets its own result instead of an
 * error the form would have to parse out of a message.
 */
export type SignUpResult =
  {status: 'active'; session: ChapchapSession} | {status: 'confirm-email'}

export async function signUp(params: {
  email: string
  password: string
  schoolId: string
  username: string
  inviteCode: string
}): Promise<SignUpResult> {
  const {anonKey} = config()
  // The school access code is validated server-side by the signup trigger;
  // the client never decides whether a code is valid. It is only normalised,
  // because the stored hash is of the lowercase code.
  const result = await request<AuthTokens>('/auth/v1/signup', {
    method: 'POST',
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: params.email,
      password: params.password,
      data: {
        chapchap_signup: 'v1',
        chapchap_school_id: params.schoolId,
        chapchap_username: params.username,
        chapchap_invite_code: normalizeAccessCode(params.inviteCode),
      },
    }),
  })
  if (!result.access_token || !result.refresh_token || !result.user?.id) {
    return {status: 'confirm-email'}
  }
  return {
    status: 'active',
    session: await sessionFromTokens(result.access_token, result.refresh_token),
  }
}

export async function signIn(params: {
  email: string
  password: string
}): Promise<ChapchapSession> {
  const result = await request<AuthTokens>(
    '/auth/v1/token?grant_type=password',
    {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email: params.email, password: params.password}),
    },
  )
  const tokens = requireTokens(result)
  return sessionFromTokens(tokens.accessToken, tokens.refreshToken)
}

export async function getSession(
  accessToken: string,
): Promise<ChapchapSession> {
  return sessionFromTokens(accessToken, '')
}

export async function signOut(accessToken: string): Promise<void> {
  await request(
    '/auth/v1/logout',
    {method: 'POST', headers: {'Content-Type': 'application/json'}},
    accessToken,
  )
}

export async function resolveHandle(
  handle: string,
  accessToken: string,
): Promise<string> {
  const profiles = await request<{id: string}[]>(
    profileByHandlePath(handle),
    {},
    accessToken,
  )
  if (!profiles[0]) throw new Error('Handle not found')
  return didForUser(profiles[0].id)
}

export async function fetchSamplePosts(accessToken: string, limit = 50) {
  return request<
    {id: string; author_id: string; body: string; created_at: string}[]
  >(
    `/rest/v1/chapchap_posts?select=id%2Cauthor_id%2Cbody%2Ccreated_at&order=created_at.desc&limit=${limit}`,
    {},
    accessToken,
  )
}
