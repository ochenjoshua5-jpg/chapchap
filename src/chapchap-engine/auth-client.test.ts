import AsyncStorage from '@react-native-async-storage/async-storage'

import {
  clearSession,
  fetchSamplePosts,
  loadSession,
  signIn,
  signOut,
  signUp,
  storeSession,
} from './auth-client'

const SUPABASE_URL = 'https://project.supabase.co'
const ANON_KEY = 'anon-key'

const schoolId = '11111111-1111-4111-8111-111111111111'
const userId = '22222222-2222-4222-8222-222222222222'
const handle = 'alice.naalyass.ug'

function mockFetch(handlers: Record<string, (init?: RequestInit) => Response>) {
  globalThis.fetch = jest.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'https://x.invalid').pathname
      const handler = Object.entries(handlers).find(([p]) =>
        path.startsWith(p),
      )?.[1]
      if (!handler) throw new Error(`unmocked fetch ${path}`)
      return handler(init)
    },
  ) as unknown as typeof fetch
}

const storage = new Map<string, string>()

beforeEach(() => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = SUPABASE_URL
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = ANON_KEY
  jest.clearAllMocks()
  storage.clear()
  ;(
    AsyncStorage as jest.Mocked<typeof AsyncStorage>
  ).getItem.mockImplementation(async key => storage.get(key) ?? null)
  ;(
    AsyncStorage as jest.Mocked<typeof AsyncStorage>
  ).setItem.mockImplementation(async (key, value) => {
    storage.set(key, value ?? '')
  })
  ;(
    AsyncStorage as jest.Mocked<typeof AsyncStorage>
  ).removeItem.mockImplementation(async key => {
    storage.delete(key)
  })
})

afterAll(() => {
  delete process.env.EXPO_PUBLIC_SUPABASE_URL
  delete process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY
})

describe('Supabase auth client', () => {
  it('rejects signup when the server rejects the access code', async () => {
    mockFetch({
      '/auth/v1/signup': () =>
        new Response(JSON.stringify({msg: 'Invalid school or access code'}), {
          status: 400,
        }),
    })
    await expect(
      signUp({
        email: 'alice@example.test',
        password: 'pass',
        schoolId,
        username: 'alice',
        inviteCode: 'wrong',
      }),
    ).rejects.toThrow('Invalid school or access code')
  })

  it('signs up, signs in, reloads the session, fetches posts, and logs out', async () => {
    const tokens = {
      access_token: `access-${userId}`,
      refresh_token: `refresh-${userId}`,
      user: {
        id: userId,
        email: 'alice@example.test',
        email_confirmed_at: '2026-12-07T00:00:00Z',
      },
    }
    let signedUp = false
    mockFetch({
      '/auth/v1/signup': () => {
        signedUp = true
        return new Response(JSON.stringify(tokens), {status: 200})
      },
      '/auth/v1/token': () =>
        new Response(JSON.stringify(tokens), {status: 200}),
      '/auth/v1/user': () =>
        new Response(
          JSON.stringify({
            id: userId,
            email: 'alice@example.test',
            email_confirmed_at: '2026-12-07T00:00:00Z',
          }),
          {status: 200},
        ),
      '/rest/v1/chapchap_profiles': () =>
        new Response(
          JSON.stringify([
            {id: userId, handle, school_id: schoolId, role: 'student'},
          ]),
          {status: 200},
        ),
      '/rest/v1/chapchap_posts': () =>
        new Response(
          JSON.stringify([
            {
              id: 'post1',
              author_id: userId,
              body: 'SAMPLE hello',
              created_at: '2026-12-07T00:00:00Z',
            },
          ]),
          {status: 200},
        ),
      '/auth/v1/logout': () => new Response(null, {status: 204}),
    })

    const session = await signUp({
      email: 'alice@example.test',
      password: 'pass',
      schoolId,
      username: 'alice',
      inviteCode: 'valid-code',
    })
    expect(signedUp).toBe(true)
    expect(session.handle).toBe(handle)
    expect(session.did).toMatch(/^did:plc:/)
    await storeSession(session)
    expect(AsyncStorage.setItem).toHaveBeenCalled()

    await expect(
      signIn({email: 'alice@example.test', password: 'pass'}),
    ).resolves.toMatchObject({handle})
    const loaded = await loadSession()
    expect(loaded?.handle).toBe(handle)
    expect(loaded?.accessToken).toBe(`access-${userId}`)

    const posts = await fetchSamplePosts(`access-${userId}`)
    expect(posts[0].body).toBe('SAMPLE hello')

    await signOut(`access-${userId}`)
    await clearSession()
    expect(await loadSession()).toBeNull()
    expect(AsyncStorage.removeItem).toHaveBeenCalled()
  })
})
