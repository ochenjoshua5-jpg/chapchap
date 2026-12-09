import {beforeEach, describe, expect, it, jest} from '@jest/globals'

import {signIn, signOut, signUp} from './auth-client'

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

  it('logs out remotely', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, {status: 204}))

    await signOut(validJwt)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://test.supabase.co/auth/v1/logout',
    )
  })
})
