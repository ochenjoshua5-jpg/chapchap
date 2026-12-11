import {
  ACCESS_CODE_EXPIRED_MESSAGE,
  ACCESS_CODE_LOCKED_MESSAGE,
  ACCESS_CODE_REJECTED_MESSAGE,
  ACCESS_CODE_TRIAL_ONLY_MESSAGE,
  ACCESS_CODE_WRONG_SCHOOL_MESSAGE,
  isUniversalAccessCode,
  normalizeAccessCode,
} from '#/lib/accessCode'
import {assertSupabaseConfig} from '#/lib/supabaseConfig'
import {describeAuthFailure, didForUser, NETWORK_ERROR_MESSAGE} from './auth'
import {markUserFacing, userFacingError} from './http'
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

/** Keeps the provider's stable failure code alongside its safe display copy. */
class AuthClientFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'AuthClientFailure'
    markUserFacing(this)
  }
}

function errorCodeOf(error: unknown): string | undefined {
  return error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : undefined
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
  const controller = new AbortController()
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, 15_000)
  try {
    const res = await fetch(`${origin}${path}`, {
      ...init,
      headers,
      signal: controller.signal,
    })
    if (!res.ok) {
      // Same wording as the auth router so both paths read the same to students,
      // while retaining the discriminator for cases with a follow-up action.
      const body = await res.json().catch(() => ({}))
      const failure = describeAuthFailure(res.status, body)
      throw new AuthClientFailure(failure.code, failure.message)
    }
    if (res.status === 204) return undefined as T
    // GoTrue answers some calls (password recovery, for one) with 200 and no
    // body, so a successful response is not always JSON.
    const text = await res.text()
    return (text ? JSON.parse(text) : undefined) as T
  } catch (error) {
    if (timedOut) {
      throw new AuthClientFailure('Timeout', 'Request timed out')
    }
    if (error instanceof Error && error.name === 'AbortError') throw error
    if (error instanceof AuthClientFailure) throw error
    throw userFacingError(NETWORK_ERROR_MESSAGE)
  } finally {
    clearTimeout(timeout)
  }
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
    throw userFacingError('Malformed Supabase auth response')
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
  if (!user?.id) throw userFacingError('Unable to load session profile')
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
  if (!profile) throw userFacingError('Account is not enrolled in a school')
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
      throw userFacingError(
        'Guest access is not available right now. Sign in or create an account.',
      )
    }
    throw error
  }
  if (!result.user?.is_anonymous) {
    // Anonymous sign-ins are disabled project-wide, or a stray account was
    // created with an email: either way this is not a guest session.
    throw userFacingError(
      'Guest access is not available right now. Sign in or create an account.',
    )
  }
  const {accessToken, refreshToken} = requireTokens(result)
  return {accessToken, refreshToken, userId: result.user.id}
}

/**
 * Redeem a school access code for a guest grant.
 *
 * The database decides whether the code is valid. Since migration 010 a
 * rejected code is not an error but an empty result: the RPC has to keep the
 * failure row it just recorded, and an exception would roll it back. Migration
 * 011 adds a `locked` flag to that answer, so the fifth failure — the one that
 * uses up the budget — reaches the screen as the lockout instead of "not
 * accepted". Migration 016 appends a machine-readable failure_code to the
 * non-raising answer, so wrong-school and expired codes stay distinct without
 * rolling back the recorded guess.
 */
async function redeemGuestGrant(
  accessToken: string,
  schoolId: string,
  code: string,
): Promise<void> {
  const granted = await request<
    {
      granted?: boolean
      locked?: boolean
      school_id?: string
      failure_code?: string | null
    }[]
  >(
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
  // One row comes back for a caller who was allowed to try: `granted` for an
  // accepted code, `granted: false` with `locked: true` on the fifth failure.
  const answer = Array.isArray(granted) ? granted[0] : undefined
  if (!answer) {
    throw new AuthClientFailure(
      'InvalidAccessCode',
      ACCESS_CODE_REJECTED_MESSAGE,
    )
  }
  if (answer.locked) {
    throw userFacingError(ACCESS_CODE_LOCKED_MESSAGE)
  }
  // Migration 011 answers with an explicit `granted` flag; the revision before
  // it answered with the granted row itself, so a non-null `school_id` is just
  // as good a yes and keeps the deployed site working on either schema.
  const accepted =
    answer.granted === true ||
    (answer.granted === undefined && Boolean(answer.school_id))
  if (!accepted) {
    if (answer.failure_code === 'wrong_school') {
      throw userFacingError(ACCESS_CODE_WRONG_SCHOOL_MESSAGE)
    }
    if (answer.failure_code === 'expired_code') {
      throw userFacingError(ACCESS_CODE_EXPIRED_MESSAGE)
    }
    if (answer.failure_code) {
      // Migration 016 supplied a specific result; do not treat a disabled or
      // revoked universal code as the pre-migration trial fallback.
      throw userFacingError(ACCESS_CODE_REJECTED_MESSAGE)
    }
    // Older RPCs returned a generic false row with no failure_code. Preserve
    // the trial fallback only for that legacy response.
    throw new AuthClientFailure(
      'InvalidAccessCode',
      ACCESS_CODE_REJECTED_MESSAGE,
    )
  }
}

/**
 * The anonymous user a visitor is currently guessing codes with.
 *
 * It is kept between attempts on purpose. Migration 010 counts failures per
 * user, so minting a fresh anonymous user for every wrong code — which is what
 * this used to do — gave every guess a fresh budget and made the limit
 * unreachable from the UI. The identity has no grant and therefore reads
 * nothing; only a redeemed code turns it into a session.
 */
let pendingGuest: {accessToken: string; refreshToken: string} | null = null

/** Drop the pending guest, e.g. after its token expired or it was locked out. */
export function forgetPendingGuest() {
  pendingGuest = null
}

/**
 * Sign in as a read-only guest of one school.
 *
 * On a rejected code the anonymous user is kept (see above) so the next attempt
 * counts against the same failure budget; the thrown error already says what is
 * wrong. Only an accepted code promotes it to a session.
 */
export async function signInAsGuest(params: {
  schoolId: string
  code: string
}): Promise<ChapchapSession> {
  pendingGuest ??= await createAnonymousUser()
  const {accessToken, refreshToken} = pendingGuest
  try {
    await redeemGuestGrant(accessToken, params.schoolId, params.code)
  } catch (error) {
    if (
      error instanceof Error &&
      /Authentication required/i.test(error.message)
    ) {
      // The anonymous token expired after an hour of attempts; the next try
      // starts a new one rather than failing forever.
      forgetPendingGuest()
      logRejectedAccessCode(params, 'expired_guest_token', error)
      throw error
    }
    /*
     * The universal trial code (`src/lib/accessCode.ts`) is accepted for every
     * school by migration 012. On an older schema the rejection is generic, so
     * a visitor could otherwise be locked out of the published read-only trial.
     * Migration 016 supplies explicit outcomes; those never enter this fallback,
     * so an expired or revoked code is not silently treated as a trial.
     */
    if (
      isUniversalAccessCode(params.code) &&
      errorCodeOf(error) === 'InvalidAccessCode'
    ) {
      logRejectedAccessCode(params, 'universal_code_trial_fallback', error)
      forgetPendingGuest()
      return sessionFromTokens(accessToken, refreshToken)
    }
    logRejectedAccessCode(params, describeCodeRejection(error), error)
    throw error
  }
  forgetPendingGuest()
  return sessionFromTokens(accessToken, refreshToken)
}

/**
 * One line per refused code, with a machine-readable reason and never the code
 * itself. The database records the same attempts in `chapchap_code_attempts`
 * (migration 012 adds `reason` there), so a support question can be answered
 * from either side.
 */
function describeCodeRejection(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (/Too many attempts/i.test(message)) return 'locked'
  if (/different school/i.test(message)) return 'wrong_school'
  if (/expired/i.test(message)) return 'expired_code'
  if (/incorrect|not accepted/i.test(message)) return 'wrong_code'
  if (/unavailable/i.test(message)) return 'guest_access_unavailable'
  return 'unknown'
}

function logRejectedAccessCode(
  params: {schoolId: string; code: string},
  reason: string,
  error: unknown,
) {
  const normalised = normalizeAccessCode(params.code)
  console.warn('[chapchap] access code rejected', {
    reason,
    schoolId: params.schoolId,
    codeLength: normalised.length,
    universal: isUniversalAccessCode(params.code),
    detail: error instanceof Error ? error.message : String(error),
  })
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
  let result: AuthTokens
  try {
    result = await request<AuthTokens>('/auth/v1/signup', {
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
  } catch (error) {
    /*
     * The universal code enrolls at every school once migration 012 is applied
     * (the signup trigger uses the same `chapchap_code_accepted` as the guest
     * path). Older deployments answer a rejected universal code generically,
     * so that legacy InvalidAccessCode result keeps the read-only trial copy.
     * Migration 016's explicit wrong/expired/wrong-school outcomes bypass it.
     */
    if (
      isUniversalAccessCode(params.inviteCode) &&
      errorCodeOf(error) === 'InvalidAccessCode'
    ) {
      logRejectedAccessCode(
        {schoolId: params.schoolId, code: params.inviteCode},
        'universal_code_trial_only',
        error,
      )
      throw userFacingError(ACCESS_CODE_TRIAL_ONLY_MESSAGE)
    }
    throw error
  }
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

/**
 * Ask Supabase to email a password-reset link.
 *
 * Always resolves for a syntactically valid address: GoTrue does not say whether
 * the account exists, and neither should this screen — that would turn the form
 * into an account oracle.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  await request('/auth/v1/recover', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email}),
  })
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
  if (!profiles[0]) throw userFacingError('Handle not found')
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
