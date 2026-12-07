import {sha256} from 'js-sha256'

import {NETWORK_DID} from './feeds'

type Fetcher = typeof fetch
type School = {id: string; handle_suffix: string}
type Profile = {id: string; handle: string}
type AuthUser = {id: string; email?: string; email_confirmed_at?: string}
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
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message)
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
    const res = await requestFetch(`${origin}${path}`, {...init, headers})
    if (!res.ok)
      throw new AuthError(
        'AuthFailed',
        'Authentication or account lookup failed',
        res.status,
      )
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

  async function sessionResult(result: AuthResult) {
    if (!result.access_token || !result.refresh_token || !result.user?.id) {
      throw new AuthError(
        'EmailConfirmationRequired',
        'Account created; confirm your email before signing in',
      )
    }
    const profile = await profileBy('id', result.user.id, result.access_token)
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
          // The code is sent unchanged to the signup trigger; only the server checks it.
          const result = await request<AuthResult>('/auth/v1/signup', {
            method: 'POST',
            body: JSON.stringify({
              email: body.email,
              password: body.password,
              data: {
                chapchap_signup: 'v1',
                chapchap_school_id: school.id,
                chapchap_username: body.handle.slice(
                  0,
                  -school.handle_suffix.length,
                ),
                chapchap_invite_code: body.inviteCode,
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
          const profile = await profileBy('id', user.id, token)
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
      return Response.json(output)
    } catch (error) {
      const safe =
        error instanceof AuthError
          ? error
          : new AuthError('InternalError', 'Authentication failed', 500)
      return Response.json(
        {error: safe.code, message: safe.message},
        {status: safe.status},
      )
    }
  }
}

export function createConfiguredAuthRouter() {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anonKey)
    throw new Error('Supabase URL and anon key are required')
  return createAuthRouter({url, anonKey})
}
