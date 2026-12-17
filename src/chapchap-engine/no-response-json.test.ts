import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals'

import {createAuthRouter} from './auth'
import {ChapChapSession} from './ChapChapSession'
import {isUserFacingError, jsonResponse} from './http'

/*
 * React Native ships a fetch polyfill that implements the Response *instance*
 * methods (`json()`, `text()`, `clone()`) but not the static `Response.json`
 * shortcut that browsers and Node 18+ have. `Response.json(...)` therefore
 * throws `TypeError: undefined is not a function` on device - on the sign-in
 * success path, and again inside the catch block that was supposed to report a
 * failure, which is how a wrong password turned into a crash.
 *
 * These tests delete the static helper before importing anything under test, so
 * they run with the same Response the app has on Hermes. They fail against the
 * old code and pass against the shared `jsonResponse` helper.
 */

type User = {id: string; email: string; password: string; handle: string}

const USER: User = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'student@example.test',
  password: 'secret-password',
  handle: 'student.naalyass.ug',
}

const TOKENS = {
  access_token: 'access-token',
  refresh_token: 'refresh-token',
  user: {
    id: USER.id,
    email: USER.email,
    email_confirmed_at: '2026-01-01T00:00:00Z',
  },
}

/**
 * A stand-in for Supabase: one account, correct password only, and the two
 * REST calls the router makes (schools, profile).
 */
function mockSupabase(
  overrides: {
    signup?: () => Response
    token?: () => Response
  } = {},
): jest.Mock<typeof fetch> {
  const fetcher = jest.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input))
    const body = init?.body ? JSON.parse(String(init.body)) : {}
    if (url.pathname === '/auth/v1/token') {
      if (overrides.token) return overrides.token()
      const ok = body.email === USER.email && body.password === USER.password
      return ok
        ? jsonResponse(TOKENS)
        : jsonResponse(
            {
              code: 400,
              error_code: 'invalid_credentials',
              msg: 'Invalid login credentials',
            },
            400,
          )
    }
    if (url.pathname === '/rest/v1/chapchap_profiles') {
      return jsonResponse([{id: USER.id, handle: USER.handle}])
    }
    if (url.pathname === '/rest/v1/chapchap_schools') {
      return jsonResponse([{id: 'school', handle_suffix: '.naalyass.ug'}])
    }
    if (url.pathname === '/auth/v1/signup') {
      if (overrides.signup) return overrides.signup()
      return jsonResponse(TOKENS)
    }
    if (url.pathname === '/auth/v1/user') {
      return jsonResponse({id: USER.id, email: USER.email})
    }
    return jsonResponse({}, 404)
  })
  return fetcher
}

const routerWith = (fetcher: jest.Mock<typeof fetch>) =>
  createAuthRouter({
    url: 'https://project.supabase.co',
    anonKey: 'anon-key',
    fetch: fetcher as unknown as typeof fetch,
  })

let savedJson: unknown

beforeAll(() => {
  // Mimic React Native: the static helper simply is not there.
  savedJson = (Response as unknown as {json?: unknown}).json
  delete (Response as unknown as {json?: unknown}).json
})

afterAll(() => {
  if (savedJson !== undefined) {
    ;(Response as unknown as {json?: unknown}).json = savedJson
  }
})

describe('with Response.json missing (React Native)', () => {
  beforeEach(() => {
    expect((Response as unknown as {json?: unknown}).json).toBeUndefined()
  })

  it('createSession returns a session instead of throwing', async () => {
    const route = routerWith(mockSupabase())
    const res = await route('/xrpc/com.atproto.server.createSession', {
      method: 'POST',
      body: JSON.stringify({
        identifier: USER.email,
        password: USER.password,
      }),
    })

    expect(res.status).toBe(200)
    const data = (await res.json()) as {
      did: string
      handle: string
      accessJwt: string
    }
    expect(data.handle).toBe(USER.handle)
    expect(data.accessJwt).toBe('access-token')
    expect(data.did).toMatch(/^did:plc:/)
  })

  it('a wrong password answers "Wrong email or password." with 400', async () => {
    const route = routerWith(mockSupabase())
    const res = await route('/xrpc/com.atproto.server.createSession', {
      method: 'POST',
      body: JSON.stringify({identifier: USER.email, password: 'wrong'}),
    })

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toEqual({
      error: 'InvalidCredentials',
      message: 'Wrong email or password.',
    })
  })

  it('an unconfirmed email says to confirm it', async () => {
    const route = routerWith(
      mockSupabase({
        token: () =>
          jsonResponse(
            {
              error_code: 'email_not_confirmed',
              msg: 'Email not confirmed',
            },
            400,
          ),
      }),
    )
    const res = await route('/xrpc/com.atproto.server.createSession', {
      method: 'POST',
      body: JSON.stringify({
        identifier: USER.email,
        password: USER.password,
      }),
    })

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toEqual({
      error: 'EmailNotConfirmed',
      message: 'Please confirm your email, then sign in.',
    })
  })

  it('createAccount on an existing email says the account exists', async () => {
    const route = routerWith(
      mockSupabase({
        signup: () =>
          jsonResponse(
            {
              code: 422,
              error_code: 'user_already_exists',
              msg: 'User already registered',
            },
            422,
          ),
      }),
    )
    const res = await route('/xrpc/com.atproto.server.createAccount', {
      method: 'POST',
      body: JSON.stringify({
        email: USER.email,
        password: USER.password,
        handle: 'student.naalyass.ug',
        inviteCode: 'fixture-school-code',
      }),
    })

    expect(res.status).toBe(422)
    await expect(res.json()).resolves.toEqual({
      error: 'AccountExists',
      message: 'An account with this email already exists. Try signing in.',
    })
  })

  it('ChapChapSession.login builds a session without the static helper', async () => {
    const fetcher = mockSupabase()
    const session = await ChapChapSession.login(
      {
        service: 'https://project.supabase.co',
        identifier: USER.email,
        password: USER.password,
      },
      {fetch: fetcher as unknown as typeof fetch},
    )

    expect(session.handle).toBe(USER.handle)
    expect(session.session.accessJwt).toBe('access-token')
    expect(session.destroyed).toBe(false)
  })

  it('ChapChapSession.login surfaces the friendly reason, not a TypeError', async () => {
    const fetcher = mockSupabase()
    const attempt = ChapChapSession.login(
      {
        service: 'https://project.supabase.co',
        identifier: USER.email,
        password: 'not-my-password',
      },
      {fetch: fetcher as unknown as typeof fetch},
    )

    await expect(attempt).rejects.toThrow('Wrong email or password.')
    await expect(attempt).rejects.not.toThrow('undefined is not a function')
    await expect(attempt).rejects.toMatchObject({
      message: 'Wrong email or password.',
    })
    await expect(attempt.catch(isUserFacingError)).resolves.toBe(true)
  })

  it('ChapChapSession.createAccount on an existing email is a sentence', async () => {
    const fetcher = mockSupabase({
      signup: () =>
        jsonResponse(
          {
            code: 422,
            error_code: 'user_already_exists',
            msg: 'User already registered',
          },
          422,
        ),
    })
    const attempt = ChapChapSession.createAccount(
      {
        email: USER.email,
        password: USER.password,
        handle: 'student.naalyass.ug',
        inviteCode: 'fixture-school-code',
      },
      {
        service: 'https://project.supabase.co',
        fetch: fetcher as unknown as typeof fetch,
      },
    )

    await expect(attempt).rejects.toThrow(
      'An account with this email already exists. Try signing in.',
    )
  })

  it('ChapChapSession.createAccount succeeds for a new account', async () => {
    const session = await ChapChapSession.createAccount(
      {
        email: USER.email,
        password: USER.password,
        handle: 'student.naalyass.ug',
        inviteCode: 'fixture-school-code',
      },
      {
        service: 'https://project.supabase.co',
        fetch: mockSupabase() as unknown as typeof fetch,
      },
    )

    expect(session.handle).toBe(USER.handle)
  })
})
