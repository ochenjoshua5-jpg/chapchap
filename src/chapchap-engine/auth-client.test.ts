import AsyncStorage from '@react-native-async-storage/async-storage'
import {beforeEach, describe, expect, it, jest} from '@jest/globals'

import {
  clearSession,
  loadSession,
  refreshSession,
  signIn,
  signOut,
  storeSession,
} from './auth-client'

const validJwt = `eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.${Buffer.from(
  JSON.stringify({exp: Math.floor(Date.now() / 1000) + 3600}),
).toString('base64url')}.signature`
const expiredJwt = `eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.${Buffer.from(
  JSON.stringify({exp: 1}),
).toString('base64url')}.signature`
const sessionTokens = {
  access_token: validJwt,
  refresh_token: 'refresh-token',
  user: {id: '11111111-1111-4111-8111-111111111111', email: 'person@example.test', email_confirmed_at: 'now'},
}
const profile = [{id: '11111111-1111-4111-8111-111111111111', handle: 'person.school.test'}]
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {'content-type': 'application/json'},
  })

const fetchMock = jest.fn<typeof fetch>()

describe('Supabase auth client', () => {
  beforeEach(async () => {
    fetchMock.mockReset()
    global.fetch = fetchMock
    await clearSession()
  })

  it('signs in and loads the ChapChap profile', async () => {
    fetchMock
      .mockResolvedValueOnce(response(sessionTokens))
      .mockResolvedValueOnce(response(sessionTokens.user))
      .mockResolvedValueOnce(response(profile))

    await expect(signIn({email: 'person@example.test', password: 'secret'})).resolves.toMatchObject({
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

  it('surfaces invalid credentials from Supabase', async () => {
    fetchMock.mockResolvedValueOnce(response({msg: 'Invalid login credentials'}, 400))
    await expect(
      signIn({email: 'person@example.test', password: 'bad'}),
    ).rejects.toThrow('Invalid login credentials')
  })

  it('surfaces network failures', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline'))
    await expect(
      signIn({email: 'person@example.test', password: 'secret'}),
    ).rejects.toThrow('offline')
  })

  it('rejects malformed token responses', async () => {
    fetchMock.mockResolvedValueOnce(response({access_token: validJwt}))
    await expect(
      signIn({email: 'person@example.test', password: 'secret'}),
    ).rejects.toThrow('Malformed Supabase auth response')
  })

  it('refreshes an expired stored access token and persists rotated tokens', async () => {
    await storeSession({
      accessToken: expiredJwt,
      refreshToken: 'refresh-token',
      email: 'person@example.test',
      handle: 'person.school.test',
      did: 'did:web:chapchap.app:user-1',
      emailConfirmed: true,
    })
    fetchMock
      .mockResolvedValueOnce(response({...sessionTokens, access_token: validJwt, refresh_token: 'rotated'}))
      .mockResolvedValueOnce(response(sessionTokens.user))
      .mockResolvedValueOnce(response(profile))

    await expect(loadSession()).resolves.toMatchObject({
      accessToken: validJwt,
      refreshToken: 'rotated',
    })
    expect(fetchMock.mock.calls[0]?.[0]).toContain('grant_type=refresh_token')
    await expect(AsyncStorage.getItem('@chapchap/auth:session')).resolves.toContain('rotated')
  })

  it('logs out remotely and clears local session data', async () => {
    await storeSession({
      accessToken: validJwt,
      refreshToken: 'refresh-token',
      email: 'person@example.test',
      handle: 'person.school.test',
      did: 'did:web:chapchap.app:user-1',
      emailConfirmed: true,
    })
    fetchMock.mockResolvedValueOnce(new Response(null, {status: 204}))

    await signOut(validJwt)
    await clearSession()
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://test.supabase.co/auth/v1/logout')
    expect(await AsyncStorage.getItem('@chapchap/auth:session')).toBeNull()
  })
})
