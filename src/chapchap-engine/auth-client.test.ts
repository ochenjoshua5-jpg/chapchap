import {beforeEach, describe, expect, it, jest} from '@jest/globals'

import {
  ACCESS_CODE_EXPIRED_MESSAGE,
  ACCESS_CODE_LOCKED_MESSAGE,
  ACCESS_CODE_REJECTED_MESSAGE,
  ACCESS_CODE_TRIAL_ONLY_MESSAGE,
  ACCESS_CODE_WRONG_SCHOOL_MESSAGE,
} from '#/lib/accessCode'
import {
  forgetPendingGuest,
  signIn,
  signInAsGuest,
  signOut,
  signUp,
} from './auth-client'

const validJwt = `eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.${Buffer.from(
  JSON.stringify({exp: Math.floor(Date.now() / 1000) + 3600}),
).toString('base64url')}.signature`
const sessionTokens = {
  access_token: validJwt,
  refresh_token: 'refresh-token',
  user: {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'person@example.test',
    email_confirmed_at: 'now',
  },
}
const profile = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    handle: 'person.school.test',
  },
]
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {'content-type': 'application/json'},
  })

const fetchMock = jest.fn<typeof fetch>()

describe('Supabase auth client', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    global.fetch = fetchMock
    // The anonymous user a guest guesses codes with lives at module scope, so
    // one test's pending guest must not leak into the next.
    forgetPendingGuest()
  })

  it('signs in and loads the ChapChap profile', async () => {
    fetchMock
      .mockResolvedValueOnce(response(sessionTokens))
      .mockResolvedValueOnce(response(sessionTokens.user))
      .mockResolvedValueOnce(response(profile))

    await expect(
      signIn({email: 'person@example.test', password: 'secret'}),
    ).resolves.toMatchObject({
      accessToken: validJwt,
      refreshToken: 'refresh-token',
      handle: 'person.school.test',
      email: 'person@example.test',
    })
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      'https://test.supabase.co/auth/v1/token?grant_type=password',
      'https://test.supabase.co/auth/v1/user',
      'https://test.supabase.co/rest/v1/chapchap_profiles?select=id%2Chandle%2Cschool_id%2Crole&id=eq.11111111-1111-4111-8111-111111111111&limit=1',
    ])
  })

  it('aborts a request after fifteen seconds with a timeout code', async () => {
    jest.useFakeTimers()
    fetchMock.mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'))
          })
        }),
    )

    try {
      const pending = signIn({email: 'person@example.test', password: 'secret'})
      const rejection = expect(pending).rejects.toMatchObject({
        code: 'Timeout',
        message: 'Request timed out',
      })
      await jest.advanceTimersByTimeAsync(15_000)
      await rejection
      expect(fetchMock).toHaveBeenCalledTimes(1)
    } finally {
      jest.useRealTimers()
    }
  })

  it('surfaces invalid credentials in student-friendly words', async () => {
    fetchMock.mockResolvedValueOnce(
      response({msg: 'Invalid login credentials'}, 400),
    )
    await expect(
      signIn({email: 'person@example.test', password: 'bad'}),
    ).rejects.toThrow('Wrong email or password.')
  })

  it('surfaces a duplicate signup in student-friendly words', async () => {
    fetchMock.mockResolvedValueOnce(
      response(
        {
          code: 422,
          error_code: 'user_already_exists',
          msg: 'User already registered',
        },
        422,
      ),
    )
    await expect(
      signUp({
        email: 'person@example.test',
        password: 'secret',
        schoolId: 'school',
        username: 'person',
        inviteCode: 'code',
      }),
    ).rejects.toThrow(
      'An account with this email already exists. Try signing in.',
    )
  })

  it('keeps duplicate email and username signup responses distinct', async () => {
    const params = {
      email: 'person@example.test',
      password: 'secret',
      schoolId: 'school',
      username: 'person',
      inviteCode: 'code',
    }

    fetchMock.mockResolvedValueOnce(
      response(
        {
          error_code: 'user_already_exists',
          msg: 'User already registered',
        },
        422,
      ),
    )
    await expect(signUp(params)).rejects.toMatchObject({
      code: 'AccountExists',
      message: 'An account with this email already exists. Try signing in.',
    })

    fetchMock.mockResolvedValueOnce(
      response({code: 'CH004', message: 'CHAPCHAP_USERNAME_TAKEN'}, 500),
    )
    await expect(signUp(params)).rejects.toMatchObject({
      code: 'UsernameTaken',
      message: 'That username is already taken. Choose another one.',
    })
  })

  it.each([
    {
      name: 'expired',
      code: 'CH002',
      marker: 'CHAPCHAP_ACCESS_CODE_EXPIRED',
      resultCode: 'AccessCodeExpired',
      message: ACCESS_CODE_EXPIRED_MESSAGE,
    },
    {
      name: 'issued for another school',
      code: 'CH003',
      marker: 'CHAPCHAP_ACCESS_CODE_WRONG_SCHOOL',
      resultCode: 'WrongSchool',
      message: ACCESS_CODE_WRONG_SCHOOL_MESSAGE,
    },
  ])(
    'shows the specific $name code message',
    async ({code, marker, resultCode, message}) => {
      fetchMock.mockResolvedValueOnce(response({code, message: marker}, 400))
      await expect(
        signUp({
          email: 'person@example.test',
          password: 'secret',
          schoolId: 'school',
          username: 'person',
          inviteCode: 'school-code',
        }),
      ).rejects.toMatchObject({code: resultCode, message})
    },
  )

  it('reports a signup that still needs the email confirmed', async () => {
    // GoTrue answers 200, with the user and no session, when confirmation is on.
    fetchMock.mockResolvedValueOnce(
      response({
        id: '22222222-2222-4222-8222-000000000001',
        email: 'person@example.test',
        email_confirmed_at: null,
      }),
    )
    await expect(
      signUp({
        email: 'person@example.test',
        password: 'secret',
        schoolId: 'school',
        username: 'person',
        inviteCode: 'code',
      }),
    ).resolves.toEqual({status: 'confirm-email'})
  })

  it('returns the session when the signup is confirmed immediately', async () => {
    fetchMock
      .mockResolvedValueOnce(response(sessionTokens))
      .mockResolvedValueOnce(response(sessionTokens.user))
      .mockResolvedValueOnce(response(profile))
    await expect(
      signUp({
        email: 'person@example.test',
        password: 'secret',
        schoolId: 'school',
        username: 'person',
        inviteCode: 'code',
      }),
    ).resolves.toMatchObject({
      status: 'active',
      session: {handle: 'person.school.test'},
    })
  })

  it('normalises the access code before it is sent to the server', async () => {
    fetchMock.mockResolvedValueOnce(
      response({
        id: '22222222-2222-4222-8222-000000000001',
        email: 'person@example.test',
        email_confirmed_at: null,
      }),
    )
    await signUp({
      email: 'person@example.test',
      password: 'secret',
      schoolId: 'school',
      username: 'person',
      inviteCode: '  12ABc ',
    })

    const [, init] = fetchMock.mock.calls[0]!
    expect(JSON.parse(String(init?.body)).data).toMatchObject({
      // The server stores sha256(lowercase(code)), so this must be the exact
      // string it hashes: trimmed and lowercased.
      chapchap_invite_code: '12abc',
    })
  })

  it('surfaces network failures', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline'))
    await expect(
      signIn({email: 'person@example.test', password: 'secret'}),
    ).rejects.toThrow('No connection. Check your internet and retry.')
  })

  it('rejects malformed token responses', async () => {
    fetchMock.mockResolvedValueOnce(response({access_token: validJwt}))
    await expect(
      signIn({email: 'person@example.test', password: 'secret'}),
    ).rejects.toThrow('Malformed Supabase auth response')
  })

  it('signs in as a guest, then redeems the school access code', async () => {
    const guestUser = {
      id: '33333333-3333-4333-8333-333333333333',
      is_anonymous: true,
    }
    fetchMock
      // An anonymous user is a signup with an empty body.
      .mockResolvedValueOnce(
        response({
          access_token: validJwt,
          refresh_token: 'guest-refresh',
          user: guestUser,
        }),
      )
      // The grant is redeemed with the anonymous access token; migration 011
      // answers with one row, `granted` set, when the code was accepted.
      .mockResolvedValueOnce(
        response([
          {
            granted: true,
            locked: false,
            school_id: 'school-1',
            network_id: 'n1',
          },
        ]),
      )
      // Session resolution sees the anonymous user and never asks for a profile.
      .mockResolvedValueOnce(response(guestUser))

    await expect(
      // Typed with the wrong case and stray spaces, as a student would.
      signInAsGuest({schoolId: 'school-1', code: '  Code123  '}),
    ).resolves.toMatchObject({
      accessToken: validJwt,
      refreshToken: 'guest-refresh',
      handle: 'Guest',
    })

    const urls = fetchMock.mock.calls.map(([url]) => String(url))
    expect(urls).toEqual([
      'https://test.supabase.co/auth/v1/signup',
      'https://test.supabase.co/rest/v1/rpc/chapchap_guest_redeem',
      'https://test.supabase.co/auth/v1/user',
    ])
    expect(urls.some(u => u.includes('chapchap_profiles'))).toBe(false)
    const redeem = fetchMock.mock.calls[1]
    expect(JSON.parse(String(redeem?.[1]?.body))).toEqual({
      p_school: 'school-1',
      p_code: 'code123',
    })
    expect(new Headers(redeem?.[1]?.headers).get('authorization')).toBe(
      `Bearer ${validJwt}`,
    )
  })

  it('discards the anonymous user when the school code is rejected', async () => {
    fetchMock
      .mockResolvedValueOnce(
        response({
          access_token: validJwt,
          refresh_token: 'guest-refresh',
          user: {
            id: '33333333-3333-4333-8333-333333333333',
            is_anonymous: true,
          },
        }),
      )
      .mockResolvedValueOnce(
        response({code: 'P0001', message: 'Invalid school access code'}, 400),
      )
      .mockResolvedValueOnce(new Response(null, {status: 204}))

    await expect(
      signInAsGuest({schoolId: 'school-1', code: 'wrong'}),
    ).rejects.toThrow(
      'That access code is incorrect. Check it with your school and try again.',
    )

    // The anonymous user is kept: migration 010 counts failures per user, so
    // throwing it away here would give every guess a fresh budget.
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      'https://test.supabase.co/auth/v1/signup',
      'https://test.supabase.co/rest/v1/rpc/chapchap_guest_redeem',
    ])
  })

  it('opens a read-only trial session with the universal code before 012 is applied', async () => {
    const guestUser = {
      id: '33333333-3333-4333-8333-333333333333',
      is_anonymous: true,
    }
    fetchMock
      .mockResolvedValueOnce(
        response({
          access_token: validJwt,
          refresh_token: 'guest-refresh',
          user: guestUser,
        }),
      )
      // A database that has not had migration 012 yet still refuses `123abc`.
      .mockResolvedValueOnce(
        response({code: 'P0001', message: 'Invalid school access code'}, 400),
      )
      // The anonymous session is still usable: the app opens read-only.
      .mockResolvedValueOnce(response(guestUser))

    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})

    await expect(
      // Typed the way a student would: wrong case, stray spaces.
      signInAsGuest({schoolId: 'school-1', code: '  123ABC  '}),
    ).resolves.toMatchObject({handle: 'Guest', accessToken: validJwt})

    expect(warn).toHaveBeenCalledWith(
      '[chapchap] access code rejected',
      expect.objectContaining({
        reason: 'universal_code_trial_fallback',
        universal: true,
        schoolId: 'school-1',
      }),
    )
    warn.mockRestore()
  })

  it('does not open the trial session for an explicitly expired universal code', async () => {
    const guestUser = {
      id: '33333333-3333-4333-8333-333333333333',
      is_anonymous: true,
    }
    fetchMock
      .mockResolvedValueOnce(
        response({
          access_token: validJwt,
          refresh_token: 'guest-refresh',
          user: guestUser,
        }),
      )
      .mockResolvedValueOnce(
        response([
          {
            granted: false,
            locked: false,
            failure_code: 'expired_code',
          },
        ]),
      )
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})

    await expect(
      signInAsGuest({schoolId: 'school-1', code: '123abc'}),
    ).rejects.toThrow(ACCESS_CODE_EXPIRED_MESSAGE)
    expect(fetchMock.mock.calls).toHaveLength(2)
    expect(warn).toHaveBeenCalledWith(
      '[chapchap] access code rejected',
      expect.objectContaining({reason: 'expired_code'}),
    )

    warn.mockRestore()
  })

  it('still refuses any other code when the backend rejects it', async () => {
    fetchMock
      .mockResolvedValueOnce(
        response({
          access_token: validJwt,
          refresh_token: 'guest-refresh',
          user: {
            id: '33333333-3333-4333-8333-333333333333',
            is_anonymous: true,
          },
        }),
      )
      .mockResolvedValueOnce(
        response({code: 'P0001', message: 'Invalid school access code'}, 400),
      )
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})

    await expect(
      signInAsGuest({schoolId: 'school-1', code: 'not-123abc'}),
    ).rejects.toThrow(ACCESS_CODE_REJECTED_MESSAGE)

    expect(warn).toHaveBeenCalledWith(
      '[chapchap] access code rejected',
      expect.objectContaining({reason: 'wrong_code', universal: false}),
    )
    warn.mockRestore()
  })

  it('explains the trial code on signup when the backend rejects it', async () => {
    fetchMock.mockResolvedValueOnce(
      response({code: 'P0001', message: 'Invalid school or access code'}, 400),
    )
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})

    await expect(
      signUp({
        email: 'person@example.test',
        password: 'secret',
        schoolId: 'school-1',
        username: 'person',
        inviteCode: '123ABC',
      }),
    ).rejects.toThrow(ACCESS_CODE_TRIAL_ONLY_MESSAGE)

    expect(warn).toHaveBeenCalledWith(
      '[chapchap] access code rejected',
      expect.objectContaining({reason: 'universal_code_trial_only'}),
    )
    warn.mockRestore()
  })

  it('does not downgrade an explicit wrong universal code to trial-only', async () => {
    fetchMock.mockResolvedValueOnce(
      response({code: 'CH001', message: 'CHAPCHAP_ACCESS_CODE_WRONG'}, 400),
    )

    await expect(
      signUp({
        email: 'person@example.test',
        password: 'secret',
        schoolId: 'school-1',
        username: 'person',
        inviteCode: '123ABC',
      }),
    ).rejects.toMatchObject({
      code: 'AccessCodeWrong',
      message: ACCESS_CODE_REJECTED_MESSAGE,
    })
  })

  it('does not downgrade an explicitly expired universal code to trial-only', async () => {
    fetchMock.mockResolvedValueOnce(
      response({code: 'CH002', message: 'CHAPCHAP_ACCESS_CODE_EXPIRED'}, 400),
    )

    await expect(
      signUp({
        email: 'person@example.test',
        password: 'secret',
        schoolId: 'school-1',
        username: 'person',
        inviteCode: '123ABC',
      }),
    ).rejects.toMatchObject({
      code: 'AccessCodeExpired',
      message: ACCESS_CODE_EXPIRED_MESSAGE,
    })
  })

  it('reads an empty redeem result as a rejected code', async () => {
    const guestUser = {
      id: '33333333-3333-4333-8333-333333333333',
      is_anonymous: true,
    }
    fetchMock
      .mockResolvedValueOnce(
        response({
          access_token: validJwt,
          refresh_token: 'guest-refresh',
          user: guestUser,
        }),
      )
      // Migration 010 answers a rejected code with no rows, not an error, so the
      // recorded failure survives.
      .mockResolvedValueOnce(response([]))

    await expect(
      signInAsGuest({schoolId: 'school-1', code: 'wrong-code'}),
    ).rejects.toThrow(ACCESS_CODE_REJECTED_MESSAGE)

    // No session, and no extra anonymous user either.
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      'https://test.supabase.co/auth/v1/signup',
      'https://test.supabase.co/rest/v1/rpc/chapchap_guest_redeem',
    ])
  })

  it.each([
    {
      failureCode: 'wrong_school',
      message: ACCESS_CODE_WRONG_SCHOOL_MESSAGE,
    },
    {failureCode: 'expired_code', message: ACCESS_CODE_EXPIRED_MESSAGE},
  ])(
    'keeps the guest $failureCode response specific',
    async ({failureCode, message}) => {
      const guestUser = {
        id: '33333333-3333-4333-8333-333333333333',
        is_anonymous: true,
      }
      fetchMock
        .mockResolvedValueOnce(
          response({
            access_token: validJwt,
            refresh_token: 'guest-refresh',
            user: guestUser,
          }),
        )
        .mockResolvedValueOnce(
          response([
            {
              granted: false,
              locked: false,
              failure_code: failureCode,
            },
          ]),
        )
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})

      await expect(
        signInAsGuest({schoolId: 'school-1', code: 'access-code'}),
      ).rejects.toThrow(message)

      warn.mockRestore()
    },
  )

  it('answers the fifth wrong code with the lockout itself', async () => {
    const guestUser = {
      id: '33333333-3333-4333-8333-333333333333',
      is_anonymous: true,
    }
    fetchMock
      .mockResolvedValueOnce(
        response({
          access_token: validJwt,
          refresh_token: 'guest-refresh',
          user: guestUser,
        }),
      )
      // Migration 011: the failure that uses up the budget comes back as a
      // rejection that already says the caller is locked out.
      .mockResolvedValueOnce(
        response([
          {granted: false, locked: true, school_id: null, network_id: null},
        ]),
      )

    await expect(
      signInAsGuest({schoolId: 'school-1', code: 'fifth-wrong'}),
    ).rejects.toThrow(ACCESS_CODE_LOCKED_MESSAGE)
  })

  it('reuses the anonymous user across attempts, so failures accumulate', async () => {
    const guestUser = {
      id: '33333333-3333-4333-8333-333333333333',
      is_anonymous: true,
    }
    fetchMock
      .mockResolvedValueOnce(
        response({
          access_token: validJwt,
          refresh_token: 'guest-refresh',
          user: guestUser,
        }),
      )
      .mockResolvedValueOnce(response([]))
      .mockResolvedValueOnce(response([]))
      .mockResolvedValueOnce(
        response([
          {granted: false, locked: true, school_id: null, network_id: null},
        ]),
      )

    await expect(
      signInAsGuest({schoolId: 'school-1', code: 'wrong-1'}),
    ).rejects.toThrow(ACCESS_CODE_REJECTED_MESSAGE)
    await expect(
      signInAsGuest({schoolId: 'school-1', code: 'wrong-2'}),
    ).rejects.toThrow(ACCESS_CODE_REJECTED_MESSAGE)
    await expect(
      signInAsGuest({schoolId: 'school-1', code: 'right-code'}),
    ).rejects.toThrow(ACCESS_CODE_LOCKED_MESSAGE)

    // One anonymous signup for three attempts, all redeemed by the same token:
    // the database sees one user with three failures, not three strangers.
    const calls = fetchMock.mock.calls.map(([url]) => String(url))
    expect(calls.filter(u => u.endsWith('/auth/v1/signup'))).toHaveLength(1)
    const tokens = new Set(
      fetchMock.mock.calls
        .filter(([url]) => String(url).includes('chapchap_guest_redeem'))
        .map(([, init]) => new Headers(init?.headers).get('authorization')),
    )
    expect(tokens.size).toBe(1)
  })

  it('surfaces the guessing lockout in plain words', async () => {
    const guestUser = {
      id: '33333333-3333-4333-8333-333333333333',
      is_anonymous: true,
    }
    fetchMock
      .mockResolvedValueOnce(
        response({
          access_token: validJwt,
          refresh_token: 'guest-refresh',
          user: guestUser,
        }),
      )
      .mockResolvedValueOnce(
        response(
          {code: 'P0001', message: 'Too many attempts. Wait 15 minutes.'},
          400,
        ),
      )
      .mockResolvedValueOnce(new Response(null, {status: 204}))

    await expect(
      signInAsGuest({schoolId: 'school-1', code: 'right-code'}),
    ).rejects.toThrow(ACCESS_CODE_LOCKED_MESSAGE)
  })

  it('refuses when anonymous sign-ins are disabled', async () => {
    fetchMock.mockResolvedValueOnce(
      response({
        access_token: validJwt,
        refresh_token: 'refresh-token',
        user: {id: '33333333-3333-4333-8333-333333333333'},
      }),
    )

    await expect(
      signInAsGuest({schoolId: 'school-1', code: 'code123'}),
    ).rejects.toThrow('Guest access is not available right now.')
  })

  it('logs out remotely', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, {status: 204}))

    await signOut(validJwt)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://test.supabase.co/auth/v1/logout',
    )
  })
})
