import {sha256} from 'js-sha256'

import {logger} from '#/logger'
import {
  ACCESS_CODE_EXPIRED_MESSAGE,
  ACCESS_CODE_LOCKED_MESSAGE,
  ACCESS_CODE_REJECTED_MESSAGE,
  ACCESS_CODE_WRONG_SCHOOL_MESSAGE,
  normalizeAccessCode,
} from '#/lib/accessCode'
import {assertSupabaseConfig} from '#/lib/supabaseConfig'
import {isValidSchoolUsername, normalizeSchoolUsername} from '#/lib/username'
import {NETWORK_DID} from './feeds'
import {jsonResponse, markUserFacing} from './http'
import {GUEST_HANDLE} from './guest'

type Fetcher = typeof fetch
type School = {id: string; handle_suffix: string}
type Profile = {id: string; handle: string}
type AuthUser = {
  id: string
  email?: string
  email_confirmed_at?: string
  /** GoTrue marks anonymous (guest) users; they never have a profile row. */
  is_anonymous?: boolean
}
type AuthResult = {
  access_token?: string
  refresh_token?: string
  user?: AuthUser
}

type AuthConfig = {url: string; anonKey: string; fetch?: Fetcher}

/** Local identifiers only: these DIDs are not registered with the PLC directory. */
export function didForUser(id: string): `did:plc:${string}` {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  ) {
    throw new Error('Invalid account ID')
  }
  const bytes = sha256.array(id.toLowerCase()).slice(0, 15)
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
  let bits = 0
  let value = 0
  let encoded = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      encoded += alphabet[(value >>> bits) & 31]
    }
  }
  return `did:plc:${encoded}`
}

class AuthError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, message: string, status = 400) {
    super(message)
    this.name = 'AuthError'
    this.code = code
    this.status = status
    // The message is already a sentence for a student, so the session stages
    // show it verbatim instead of replacing it with a generic failure.
    markUserFacing(this)
  }
}

/**
 * What a student sees when the request never reached Supabase. Shared with the
 * client-side auth helpers so both paths read the same.
 */
export const NETWORK_ERROR_MESSAGE =
  'No connection. Check your internet and retry.'

/** Shown for failures we can't classify; the details go to the log instead. */
const GENERIC_ERROR_MESSAGE =
  'We could not complete that request. Try again in a moment.'

/**
 * The error shapes Supabase returns. GoTrue (auth) and PostgREST (data) name
 * the same thing differently: `msg`, `message`, `error_description`, or a bare
 * `error` string.
 */
type ErrorBody = {
  msg?: string
  message?: string
  error?: string | {message?: string}
  error_description?: string
  error_code?: string
  code?: string
}

function rawMessageOf(body: ErrorBody): string {
  const fromError =
    typeof body.error === 'string' ? body.error : body.error?.message
  return body.msg || body.error_description || body.message || fromError || ''
}

/**
 * Map a failed Supabase response to a short, student-friendly message.
 *
 * Order matters: the specific cases are checked before the generic one, and a
 * weak-password rejection passes Supabase's own minimum-length text through
 * because it already names the rule the student has to satisfy.
 *
 * The raw upstream message is logged only when nothing matched. Request bodies
 * (passwords, access codes) are never logged.
 */
export function describeAuthFailure(
  status: number,
  body: ErrorBody,
): {code: string; message: string} {
  const raw = rawMessageOf(body)
  const text = raw.toLowerCase()
  const errorCode = `${body.error_code ?? ''} ${body.code ?? ''}`.toLowerCase()
  const has = (pattern: RegExp) => pattern.test(text) || pattern.test(errorCode)

  // Check field-specific outcomes before provider-wide status codes. Postgres
  // and GoTrue use different wording/codes for the same signup failures.
  if (has(/too many attempts|too many tries|code_locked/)) {
    return {code: 'TooManyAttempts', message: ACCESS_CODE_LOCKED_MESSAGE}
  }
  if (
    has(
      /ch004|chapchap_username_taken|(?:chapchap[_ ]?)?username[_ ](?:already[_ ]exists|already[_ ]taken|taken|exists)|chapchap_profiles_handle_key|duplicate key.*(?:handle|username)/,
    )
  ) {
    return {
      code: 'UsernameTaken',
      message: 'That username is already taken. Choose another one.',
    }
  }
  if (
    has(
      /user[_ ]already[_ ](?:registered|exists)|email[_ ]already[_ ](?:registered|exists)/,
    )
  ) {
    return {
      code: 'AccountExists',
      message: 'An account with this email already exists. Try signing in.',
    }
  }
  if (has(/invalid school handle/)) {
    return {
      code: 'InvalidUsername',
      message: 'Choose a valid username for your school.',
    }
  }
  if (
    has(
      /ch003|chapchap_access_code_wrong_school|wrong[_ ]school|school[_ ]not[_ ]found|access[_ ]code[_ ]wrong[_ ]school/,
    )
  ) {
    return {
      code: 'WrongSchool',
      message: ACCESS_CODE_WRONG_SCHOOL_MESSAGE,
    }
  }
  if (
    has(
      /ch002|chapchap_access_code_expired|access[_ ]code[_ ]expired|expired[_ ]access[_ ]code|invite[_ ]code[_ ]expired/,
    )
  ) {
    return {
      code: 'AccessCodeExpired',
      message: ACCESS_CODE_EXPIRED_MESSAGE,
    }
  }
  if (has(/ch001|chapchap_access_code_wrong(?!_school)/)) {
    return {code: 'AccessCodeWrong', message: ACCESS_CODE_REJECTED_MESSAGE}
  }
  if (has(/email[_ ]not[_ ]confirmed|email not verified/)) {
    return {
      code: 'EmailNotConfirmed',
      message: 'Please confirm your email, then sign in.',
    }
  }
  if (has(/invalid login credentials|invalid[_ ]grant|invalid credentials/)) {
    return {code: 'InvalidCredentials', message: 'Wrong email or password.'}
  }
  if (
    has(
      /(?:invalid|incorrect|missing|wrong).{0,20}(?:access|invite|school)( |-)?code|invalid school|invalid_access_code/,
    )
  ) {
    return {code: 'InvalidAccessCode', message: ACCESS_CODE_REJECTED_MESSAGE}
  }
  if (has(/invalid[_ ]username|username[_ ]invalid/)) {
    return {
      code: 'InvalidUsername',
      message: 'Choose a valid username for your school.',
    }
  }
  if (status === 429) {
    return {
      code: 'TooManyRequests',
      message: 'Too many attempts. Wait a minute and try again.',
    }
  }
  if (has(/password should be at least|password is too short|weak password/)) {
    // Supabase already says "Password should be at least N characters."
    return {code: 'WeakPassword', message: raw}
  }
  logger.warn('Supabase auth request failed', {status, message: raw})
  return {code: 'AuthFailed', message: GENERIC_ERROR_MESSAGE}
}

/** Read the JSON error body without letting a non-JSON body mask the failure. */
async function readErrorBody(res: Response): Promise<ErrorBody> {
  try {
    return (await res.json()) as ErrorBody
  } catch {
    return {}
  }
}

/**
 * In-process handlers for auth NSIDs. Only talks to the configured Supabase
 * origin. Does not install itself into the app's existing Agent/session layer.
 * The signup database trigger must be installed before this is exposed.
 */
export function createAuthRouter(config: AuthConfig) {
  const base = new URL(config.url)
  if (
    base.protocol !== 'https:' &&
    base.hostname !== 'localhost' &&
    base.hostname !== '127.0.0.1'
  ) {
    throw new Error('Supabase URL must use HTTPS')
  }
  if (
    base.pathname !== '/' ||
    base.search ||
    base.hash ||
    base.username ||
    base.password ||
    !config.anonKey
  ) {
    throw new Error('Invalid Supabase configuration')
  }
  const requestFetch = config.fetch ?? globalThis.fetch
  const origin = base.origin

  async function request<T>(
    path: string,
    init: RequestInit = {},
    token?: string,
  ): Promise<T> {
    const headers = new Headers(init.headers)
    headers.set('apikey', config.anonKey)
    headers.set('Authorization', `Bearer ${token || config.anonKey}`)
    if (init.body) headers.set('Content-Type', 'application/json')
    let res: Response
    try {
      res = await requestFetch(`${origin}${path}`, {...init, headers})
    } catch (error) {
      // A cancelled request is not a connectivity problem; let it through.
      if (error instanceof Error && error.name === 'AbortError') throw error
      logger.warn('Supabase auth request could not reach the server', {
        error: String(error),
      })
      throw new AuthError('NetworkError', NETWORK_ERROR_MESSAGE, 503)
    }
    if (!res.ok) {
      const {code, message} = describeAuthFailure(
        res.status,
        await readErrorBody(res),
      )
      throw new AuthError(code, message, res.status)
    }
    if (res.status === 204) return undefined as T
    return (await res.json()) as T
  }

  async function schools(): Promise<School[]> {
    return request<School[]>(
      '/rest/v1/chapchap_schools?select=id%2Chandle_suffix',
    )
  }

  async function profileBy(
    field: 'id' | 'handle',
    value: string,
    accessToken: string,
  ): Promise<Profile> {
    const result = await request<Profile[]>(
      `/rest/v1/chapchap_profiles?select=id%2Chandle&${field}=eq.${encodeURIComponent(value)}&limit=1`,
      {},
      accessToken,
    )
    if (!result[0])
      throw new AuthError('AccountNotFound', 'Account is not enrolled', 404)
    return result[0]
  }

  /**
   * Resolve the profile behind an auth user, tolerating guests.
   *
   * Guests are anonymous GoTrue users with no `chapchap_profiles` row; their
   * read access comes from a `chapchap_guest_grants` row instead (migration
   * 009). A missing profile is therefore only fatal for enrolled accounts, so
   * a guest falls back to the fixed display handle and its own derived DID.
   */
  async function profileOrGuest(
    user: AuthUser,
    accessToken: string,
  ): Promise<Profile> {
    try {
      return await profileBy('id', user.id, accessToken)
    } catch (error) {
      if (
        user.is_anonymous &&
        error instanceof AuthError &&
        error.code === 'AccountNotFound'
      ) {
        return {id: user.id, handle: GUEST_HANDLE}
      }
      throw error
    }
  }

  async function sessionResult(result: AuthResult) {
    if (!result.access_token || !result.refresh_token || !result.user?.id) {
      throw new AuthError(
        'EmailConfirmationRequired',
        'Please confirm your email, then sign in.',
      )
    }
    const profile = await profileOrGuest(result.user, result.access_token)
    return {
      did: didForUser(profile.id),
      handle: profile.handle,
      accessJwt: result.access_token,
      refreshJwt: result.refresh_token,
      email: result.user.email,
      emailConfirmed: Boolean(result.user.email_confirmed_at),
      active: true,
    }
  }

  return async function route(
    path: string,
    init: RequestInit = {},
  ): Promise<Response> {
    const url = new URL(path, 'https://chapchap.invalid')
    const nsid = url.pathname.replace(/^\/xrpc\//, '')
    const token = new Headers(init.headers)
      .get('authorization')
      ?.replace(/^Bearer\s+/i, '')
    try {
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : {}
      let output: unknown
      switch (nsid) {
        case 'com.atproto.server.describeServer':
          output = {
            did: NETWORK_DID,
            availableUserDomains: (await schools()).map(s => s.handle_suffix),
            inviteCodeRequired: true,
          }
          break
        case 'com.atproto.server.createAccount': {
          const candidates = (await schools()).filter(
            s =>
              typeof body.handle === 'string' &&
              body.handle.endsWith(s.handle_suffix),
          )
          candidates.sort(
            (a, b) => b.handle_suffix.length - a.handle_suffix.length,
          )
          const school = candidates[0]
          if (
            !school ||
            typeof body.email !== 'string' ||
            typeof body.password !== 'string'
          ) {
            throw new AuthError(
              'InvalidRequest',
              'A school handle, email and password are required',
            )
          }
          const usernamePart =
            typeof body.handle === 'string'
              ? normalizeSchoolUsername(
                  body.handle.slice(0, -school.handle_suffix.length),
                )
              : ''
          if (!isValidSchoolUsername(usernamePart)) {
            throw new AuthError(
              'InvalidUsername',
              'Choose a valid username for your school.',
            )
          }
          // The code is sent unchanged to the signup trigger; only the server checks it.
          const result = await request<AuthResult>('/auth/v1/signup', {
            method: 'POST',
            body: JSON.stringify({
              email: body.email,
              password: body.password,
              data: {
                chapchap_signup: 'v1',
                chapchap_school_id: school.id,
                chapchap_username: usernamePart,
                // Normalised once, at the wire boundary: the trigger compares
                // against sha256(lowercase code).
                chapchap_invite_code: normalizeAccessCode(
                  typeof body.inviteCode === 'string' ? body.inviteCode : '',
                ),
              },
            }),
          })
          output = await sessionResult(result)
          break
        }
        case 'com.atproto.server.createSession': {
          if (
            typeof body.identifier !== 'string' ||
            !body.identifier.includes('@') ||
            typeof body.password !== 'string'
          ) {
            throw new AuthError(
              'InvalidRequest',
              'Sign in using your email address and password',
            )
          }
          output = await sessionResult(
            await request<AuthResult>('/auth/v1/token?grant_type=password', {
              method: 'POST',
              body: JSON.stringify({
                email: body.identifier,
                password: body.password,
              }),
            }),
          )
          break
        }
        case 'com.atproto.server.refreshSession': {
          if (!token)
            throw new AuthError(
              'AuthenticationRequired',
              'Refresh token required',
              401,
            )
          output = await sessionResult(
            await request<AuthResult>(
              '/auth/v1/token?grant_type=refresh_token',
              {
                method: 'POST',
                body: JSON.stringify({refresh_token: token}),
              },
            ),
          )
          break
        }
        case 'com.atproto.server.deleteSession': {
          if (!token)
            throw new AuthError(
              'AuthenticationRequired',
              'Refresh token required',
              401,
            )
          // PasswordSession supplies the refresh token for deleteSession. Rotate
          // it first so Supabase logout can revoke the resulting access session.
          const session = await request<AuthResult>(
            '/auth/v1/token?grant_type=refresh_token',
            {
              method: 'POST',
              body: JSON.stringify({refresh_token: token}),
            },
          )
          if (!session.access_token)
            throw new AuthError('AuthFailed', 'Could not revoke session', 401)
          await request(
            '/auth/v1/logout',
            {method: 'POST'},
            session.access_token,
          )
          output = {}
          break
        }
        case 'com.atproto.server.getSession': {
          if (!token)
            throw new AuthError(
              'AuthenticationRequired',
              'Access token required',
              401,
            )
          const user = await request<AuthUser>('/auth/v1/user', {}, token)
          const profile = await profileOrGuest(user, token)
          output = {
            did: didForUser(profile.id),
            handle: profile.handle,
            email: user.email,
            emailConfirmed: Boolean(user.email_confirmed_at),
            active: true,
          }
          break
        }
        case 'com.atproto.identity.resolveHandle': {
          if (!token)
            throw new AuthError(
              'AuthenticationRequired',
              'Access token required',
              401,
            )
          const handle = url.searchParams.get('handle')
          if (!handle) throw new AuthError('InvalidRequest', 'Handle required')
          output = {
            did: didForUser((await profileBy('handle', handle, token)).id),
          }
          break
        }
        default:
          throw new AuthError(
            'UnsupportedOperation',
            'This operation is not implemented',
            501,
          )
      }
      return jsonResponse(output)
    } catch (error) {
      const safe =
        error instanceof AuthError
          ? error
          : new AuthError('InternalError', 'Authentication failed', 500)
      return jsonResponse(
        {error: safe.code, message: safe.message},
        safe.status,
      )
    }
  }
}

export function createConfiguredAuthRouter() {
  const {url, anonKey} = assertSupabaseConfig()
  return createAuthRouter({url, anonKey})
}
