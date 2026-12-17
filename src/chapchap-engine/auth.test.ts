import {isValidDid, isValidHandle} from '@atproto/syntax'

import {
  ACCESS_CODE_EXPIRED_MESSAGE,
  ACCESS_CODE_LOCKED_MESSAGE,
  ACCESS_CODE_REJECTED_MESSAGE,
  ACCESS_CODE_WRONG_SCHOOL_MESSAGE,
} from '#/lib/accessCode'
import {createAuthRouter, describeAuthFailure, didForUser} from './auth'
import {jsonResponse} from './http'

type User = {id: string; email: string; handle: string; password: string}

function mockSupabase() {
  const users: User[] = []
  const hosts: string[] = []
  let serial = 0
  const json = (value: unknown, status = 200) => jsonResponse(value, status)
  const fetcher: typeof fetch = async (input, init) => {
    const u = new URL(String(input))
    hosts.push(u.origin)
    const data = init?.body ? JSON.parse(String(init.body)) : {}
    const headers = new Headers(init?.headers)
    const token = headers.get('authorization')?.replace('Bearer ', '')
    if (u.pathname === '/rest/v1/chapchap_schools') {
      return json([{id: 'school', handle_suffix: '.naalyass.ug'}])
    }
    if (u.pathname === '/auth/v1/signup') {
      // Mimics the database signup trigger. This is NOT an integration test.
      // What the Supabase signup trigger raises for a bad code.
      if (data.data.chapchap_invite_code !== 'valid')
        return json(
          {code: 'P0001', message: 'Invalid school or access code'},
          400,
        )
      const user = {
        id: `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`,
        email: data.email,
        handle: `${data.data.chapchap_username}.naalyass.ug`,
        password: data.password,
      }
      users.push(user)
      return json({
        access_token: `access-${user.id}`,
        refresh_token: `refresh-${user.id}`,
        user,
      })
    }
    if (u.pathname === '/auth/v1/token') {
      const user = users.find(x =>
        u.searchParams.get('grant_type') === 'password'
          ? x.email === data.email && x.password === data.password
          : data.refresh_token === `refresh-${x.id}`,
      )
      return user
        ? json({
            access_token: `access-${user.id}`,
            refresh_token: `refresh-${user.id}`,
            user,
          })
        : json({}, 401)
    }
    if (u.pathname === '/auth/v1/user') {
      const user = users.find(x => token === `access-${x.id}`)
      return user ? json(user) : json({}, 401)
    }
    if (u.pathname === '/rest/v1/chapchap_profiles') {
      const current = users.find(x => token === `access-${x.id}`)
      if (!current) return json({}, 401)
      const id = u.searchParams.get('id')?.slice(3)
      const handle = u.searchParams.get('handle')?.slice(3)
      return json(
        users
          .filter(x => x.id === id || x.handle === handle)
          .map(({id: uid, handle: h}) => ({id: uid, handle: h})),
      )
    }
    if (u.pathname === '/auth/v1/logout')
      return new Response(null, {status: 204})
    return json({}, 404)
  }
  return {fetcher, hosts}
}

describe('Supabase auth router', () => {
  it('creates local PLC-shaped identifiers deterministically', () => {
    const id = '11111111-1111-4111-8111-111111111111'
    expect(didForUser(id)).toMatch(/^did:plc:[a-z2-7]{24}$/)
    expect(isValidDid(didForUser(id))).toBe(true)
    expect(didForUser(id)).toBe(didForUser(id))
  })

  it('routes signup, login, refresh, session and logout to the configured host', async () => {
    const mock = mockSupabase()
    const route = createAuthRouter({
      url: 'https://project.supabase.co',
      anonKey: 'anon',
      fetch: mock.fetcher,
    })
    const call = (method: string, body?: object, token?: string) =>
      route(`/xrpc/${method}`, {
        method: 'POST',
        body: body ? JSON.stringify(body) : undefined,
        headers: token ? {authorization: `Bearer ${token}`} : {},
      })
    const invalidUsername = await call('com.atproto.server.createAccount', {
      handle: 'qa_audit.naalyass.ug',
      email: 'qa_audit@example.test',
      password: 'pass',
      inviteCode: 'valid',
    })
    expect(invalidUsername.status).toBe(400)
    await expect(invalidUsername.json()).resolves.toMatchObject({
      error: 'InvalidUsername',
      message: 'Choose a valid username for your school.',
    })
    const validHyphenated = await call('com.atproto.server.createAccount', {
      handle: 'qa-audit.naalyass.ug',
      email: 'qa-audit@example.test',
      password: 'pass',
      inviteCode: 'valid',
    })
    expect(validHyphenated.ok).toBe(true)

    const bad = await call('com.atproto.server.createAccount', {
      handle: 'alice.naalyass.ug',
      email: 'alice@example.test',
      password: 'pass',
      inviteCode: 'wrong',
    })
    expect(bad.ok).toBe(false)
    for (const name of ['alice', 'bob']) {
      const created = await call('com.atproto.server.createAccount', {
        handle: `${name}.naalyass.ug`,
        email: `${name}@example.test`,
        password: 'pass',
        // The mock compares the raw string, like the server's trigger hashing
        // sha256(lowercase(code)) does: only client-side normalisation can make
        // a sloppily typed code pass.
        inviteCode: name === 'alice' ? ' VALID ' : 'valid',
      })
      expect(created.ok).toBe(true)
      expect(isValidHandle((await created.json()).handle)).toBe(true)
    }
    const loggedIn = await call('com.atproto.server.createSession', {
      identifier: 'alice@example.test',
      password: 'pass',
    })
    const session = await loggedIn.json()
    const resumed = await call(
      'com.atproto.server.getSession',
      undefined,
      session.accessJwt,
    )
    expect((await resumed.json()).did).toBe(session.did)
    const refreshed = await call(
      'com.atproto.server.refreshSession',
      undefined,
      session.refreshJwt,
    )
    expect((await refreshed.json()).handle).toBe('alice.naalyass.ug')
    const resolved = await route(
      '/xrpc/com.atproto.identity.resolveHandle?handle=alice.naalyass.ug',
      {headers: {authorization: `Bearer ${session.accessJwt}`}},
    )
    expect((await resolved.json()).did).toBe(session.did)
    expect(
      (
        await call(
          'com.atproto.server.deleteSession',
          undefined,
          session.refreshJwt,
        )
      ).ok,
    ).toBe(true)
    expect(new Set(mock.hosts)).toEqual(
      new Set(['https://project.supabase.co']),
    )
  })
})

describe('friendly auth failures', () => {
  const callWith = (status: number, body: unknown) => async (nsid: string) => {
    const route = createAuthRouter({
      url: 'https://project.supabase.co',
      anonKey: 'anon',
      fetch: async () => jsonResponse(body, status),
    })
    return await route(`/xrpc/${nsid}`, {
      method: 'POST',
      body: JSON.stringify({
        identifier: 'alice@example.test',
        password: 'pass',
        handle: 'alice.naalyass.ug',
        email: 'alice@example.test',
        inviteCode: 'code',
      }),
    })
  }

  it.each([
    {
      name: 'wrong password',
      status: 400,
      body: {
        error_code: 'invalid_credentials',
        msg: 'Invalid login credentials',
      },
      nsid: 'com.atproto.server.createSession',
      code: 'InvalidCredentials',
      message: 'Wrong email or password.',
    },
    {
      name: 'duplicate email account',
      status: 422,
      body: {error_code: 'user_already_exists', msg: 'User already registered'},
      nsid: 'com.atproto.server.createAccount',
      code: 'AccountExists',
      message: 'An account with this email already exists. Try signing in.',
    },
    {
      name: 'duplicate username',
      status: 500,
      body: {code: 'CH004', message: 'CHAPCHAP_USERNAME_TAKEN'},
      nsid: 'com.atproto.server.createAccount',
      code: 'UsernameTaken',
      message: 'That username is already taken. Choose another one.',
    },
    {
      name: 'duplicate handle constraint',
      status: 500,
      body: {
        code: '23505',
        message:
          'duplicate key value violates unique constraint "chapchap_profiles_handle_key"',
      },
      nsid: 'com.atproto.server.createAccount',
      code: 'UsernameTaken',
      message: 'That username is already taken. Choose another one.',
    },
    {
      name: 'unconfirmed email',
      status: 400,
      body: {error_code: 'email_not_confirmed', msg: 'Email not confirmed'},
      nsid: 'com.atproto.server.createSession',
      code: 'EmailNotConfirmed',
      message: 'Please confirm your email, then sign in.',
    },
    {
      name: 'rejected access code',
      status: 400,
      body: {code: 'P0001', message: 'Invalid school or access code'},
      nsid: 'com.atproto.server.createAccount',
      code: 'InvalidAccessCode',
      message:
        'That access code is incorrect. Check it with your school and try again.',
    },
    {
      name: 'explicit wrong access code',
      status: 400,
      body: {code: 'CH001', message: 'CHAPCHAP_ACCESS_CODE_WRONG'},
      nsid: 'com.atproto.server.createAccount',
      code: 'AccessCodeWrong',
      message: ACCESS_CODE_REJECTED_MESSAGE,
    },
    {
      name: 'wrong school access code',
      status: 400,
      body: {code: 'CH003', message: 'CHAPCHAP_ACCESS_CODE_WRONG_SCHOOL'},
      nsid: 'com.atproto.server.createAccount',
      code: 'WrongSchool',
      message:
        'That code belongs to a different school. Select the school it was issued for.',
    },
    {
      name: 'expired access code',
      status: 400,
      body: {code: 'CH002', message: 'CHAPCHAP_ACCESS_CODE_EXPIRED'},
      nsid: 'com.atproto.server.createAccount',
      code: 'AccessCodeExpired',
      message:
        'That access code has expired. Ask your school for a current code.',
    },
    {
      name: 'weak password',
      status: 422,
      body: {
        error_code: 'weak_password',
        msg: 'Password should be at least 6 characters.',
      },
      nsid: 'com.atproto.server.createAccount',
      code: 'WeakPassword',
      message: 'Password should be at least 6 characters.',
    },
    {
      name: 'rate limited',
      status: 429,
      body: {msg: 'Request rate limit reached'},
      nsid: 'com.atproto.server.createSession',
      code: 'TooManyRequests',
      message: 'Too many attempts. Wait a minute and try again.',
    },
    {
      name: 'everything else',
      status: 500,
      body: {msg: 'Internal server error'},
      nsid: 'com.atproto.server.createSession',
      code: 'AuthFailed',
      message: 'We could not complete that request. Try again in a moment.',
    },
  ])('maps $name', async ({status, body, nsid, code, message}) => {
    const res = await callWith(status, body)(nsid)
    expect(res.status).toBe(status)
    await expect(res.json()).resolves.toEqual({error: code, message})
  })

  it('resolves guest sessions without a profile, and still refuses unenrolled accounts', async () => {
    const guestId = '44444444-4444-4444-8444-444444444444'
    const fetcher: typeof fetch = async (input, init) => {
      const u = new URL(String(input))
      const token = new Headers(init?.headers)
        .get('authorization')
        ?.replace('Bearer ', '')
      if (u.pathname === '/auth/v1/user') {
        // Two authenticated users with no profile row: one anonymous (guest),
        // one a password account that never finished enrolling.
        return jsonResponse(
          token === 'guest-token'
            ? {id: guestId, is_anonymous: true}
            : {id: '55555555-5555-4555-8555-555555555555'},
        )
      }
      if (u.pathname === '/rest/v1/chapchap_profiles') return jsonResponse([])
      if (u.pathname === '/auth/v1/token') {
        return jsonResponse({
          access_token: 'guest-token',
          refresh_token: 'guest-refresh',
          user: {id: guestId, is_anonymous: true},
        })
      }
      return jsonResponse({}, 404)
    }
    const route = createAuthRouter({
      url: 'https://project.supabase.co',
      anonKey: 'anon',
      fetch: fetcher,
    })

    const session = await route('/xrpc/com.atproto.server.getSession', {
      method: 'POST',
      headers: {authorization: 'Bearer guest-token'},
    })
    expect(session.ok).toBe(true)
    await expect(session.json()).resolves.toMatchObject({
      did: didForUser(guestId),
      handle: 'Guest',
      active: true,
    })

    const refreshed = await route('/xrpc/com.atproto.server.refreshSession', {
      method: 'POST',
      headers: {authorization: 'Bearer guest-refresh'},
    })
    expect(refreshed.ok).toBe(true)
    await expect(refreshed.json()).resolves.toMatchObject({
      did: didForUser(guestId),
      handle: 'Guest',
    })

    const unenrolled = await route('/xrpc/com.atproto.server.getSession', {
      method: 'POST',
      headers: {authorization: 'Bearer password-token'},
    })
    expect(unenrolled.status).toBe(404)
    await expect(unenrolled.json()).resolves.toEqual({
      error: 'AccountNotFound',
      message: 'Account is not enrolled',
    })
  })

  it('reports a missing connection instead of a raw fetch error', async () => {
    const route = createAuthRouter({
      url: 'https://project.supabase.co',
      anonKey: 'anon',
      fetch: async () => {
        throw new TypeError('Failed to fetch')
      },
    })
    const res = await route('/xrpc/com.atproto.server.createSession', {
      method: 'POST',
      body: JSON.stringify({
        identifier: 'alice@example.test',
        password: 'pass',
      }),
    })
    expect(res.status).toBe(503)
    await expect(res.json()).resolves.toEqual({
      error: 'NetworkError',
      message: 'No connection. Check your internet and retry.',
    })
  })
})

describe('describeAuthFailure', () => {
  it('keeps duplicate email and username failures distinct', () => {
    const duplicateEmail = describeAuthFailure(422, {
      error_code: 'user_already_exists',
      msg: 'User already registered',
    })
    const duplicateUsername = describeAuthFailure(500, {
      code: 'CH004',
      message: 'CHAPCHAP_USERNAME_TAKEN',
    })

    expect(duplicateEmail.code).toBe('AccountExists')
    expect(duplicateUsername.code).toBe('UsernameTaken')
    expect(duplicateUsername.message).not.toContain('email already exists')
  })

  it('classifies invalid school handles as username errors before access-code errors', () => {
    expect(
      describeAuthFailure(400, {
        code: 'P0001',
        message: 'Invalid school handle',
      }),
    ).toEqual({
      code: 'InvalidUsername',
      message: 'Choose a valid username for your school.',
    })
    expect(
      describeAuthFailure(400, {
        code: 'P0001',
        message: 'Invalid school or access code',
      }).code,
    ).toBe('InvalidAccessCode')
  })

  it('maps the code-guessing lockout to its own line', () => {
    expect(
      describeAuthFailure(400, {
        code: 'P0001',
        message: 'Too many attempts. Wait 15 minutes.',
      }),
    ).toEqual({code: 'TooManyAttempts', message: ACCESS_CODE_LOCKED_MESSAGE})
  })

  it('keeps a lockout distinct from a wrong code', () => {
    // Same status and same SQLSTATE as the rejection below; only the wording
    // separates them, and the lockout has to win.
    expect(
      describeAuthFailure(400, {
        code: 'P0001',
        message: 'Invalid school access code',
      }),
    ).toEqual({
      code: 'InvalidAccessCode',
      message: ACCESS_CODE_REJECTED_MESSAGE,
    })
  })

  it('does not leak an unclassified database message', () => {
    const {code, message} = describeAuthFailure(400, {
      code: 'P0001',
      message: 'duplicate key value violates unique constraint',
    })
    expect(code).toBe('AuthFailed')
    expect(message).not.toContain('duplicate key')
    expect(message).not.toBe(ACCESS_CODE_REJECTED_MESSAGE)
    expect(message).not.toBe(ACCESS_CODE_LOCKED_MESSAGE)
  })
})
