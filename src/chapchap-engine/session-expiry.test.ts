import {ChapChapSession} from './ChapChapSession'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const SESSION_DATA = {
  accessJwt: 'expired-access',
  refreshJwt: 'valid-refresh',
  did: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa',
  handle: 'tester.naalyass.ug',
  email: 'tester@example.test',
  emailConfirmed: true,
  active: true,
} as never

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {'Content-Type': 'application/json'},
  })
}

function setup({
  refreshStatus,
  refreshNetworkError = false,
  expiredRequests = 1,
  expiredResponse = {
    status: 401,
    body: {code: 'PGRST301', message: 'JWT expired'},
  },
}: {
  refreshStatus?: number
  refreshNetworkError?: boolean
  expiredRequests?: number
  expiredResponse?: {status: number; body: unknown}
} = {}) {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key'
  let refreshCalls = 0
  let expiredAccessRequests = 0
  let releaseExpiredRequests!: () => void
  const expiredRequestGate = new Promise<void>(resolve => {
    releaseExpiredRequests = resolve
  })
  const onUpdated = jest.fn()
  const onDeleted = jest.fn()
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input)
    const authorization = new Headers(init?.headers).get('authorization')

    if (url.includes('/auth/v1/user')) {
      if (authorization === 'Bearer expired-access') {
        expiredAccessRequests++
        if (expiredAccessRequests === expiredRequests) releaseExpiredRequests()
        await expiredRequestGate
        return json(expiredResponse.body, expiredResponse.status)
      }
      return json({id: USER_ID, is_anonymous: true})
    }
    if (url.includes('/auth/v1/token?grant_type=refresh_token')) {
      refreshCalls++
      if (refreshNetworkError) throw new Error('Network request failed')
      if (refreshStatus) {
        return json(
          {code: 'invalid_grant', message: 'refresh token expired'},
          refreshStatus,
        )
      }
      return json({
        access_token: 'fresh-access',
        refresh_token: 'fresh-refresh',
        user: {id: USER_ID, is_anonymous: true},
      })
    }
    if (url.includes('/rest/v1/chapchap_profiles')) return json([])
    throw new Error(`Unexpected Supabase fixture request: ${url}`)
  }
  const session = new ChapChapSession(SESSION_DATA, {
    fetch,
    onUpdated,
    onDeleted,
  } as never)
  return {
    session,
    fetch,
    getRefreshCalls: () => refreshCalls,
    getExpiredAccessRequests: () => expiredAccessRequests,
    onUpdated,
    onDeleted,
  }
}

async function getStatus(session: ChapChapSession) {
  return session.fetchHandler('/xrpc/chat.bsky.actor.getStatus')
}

describe('ChapChap session access-token expiry recovery', () => {
  it('refreshes and retries the original request exactly once', async () => {
    const test = setup()

    const response = await getStatus(test.session)

    expect(response.status).toBe(200)
    expect(test.getExpiredAccessRequests()).toBe(1)
    expect(test.getRefreshCalls()).toBe(1)
    expect(test.onUpdated).toHaveBeenCalledTimes(1)
    expect(test.session.session.accessJwt).toBe('fresh-access')
    expect(test.session.session.refreshJwt).toBe('fresh-refresh')
  })

  it.each([
    {status: 400, body: {code: 'PGRST303', message: 'Expired JWT'}},
    {status: 400, body: {message: 'JWT expired'}},
    {status: 400, body: {message: 'token is expired'}},
  ])(
    'recognizes expired-token response variants: $body',
    async expiredResponse => {
      const test = setup({expiredResponse})

      const response = await getStatus(test.session)

      expect(response.status).toBe(200)
      expect(test.getRefreshCalls()).toBe(1)
      expect(test.getExpiredAccessRequests()).toBe(1)
    },
  )

  it('bounds an unreachable startup refresh to ten seconds', async () => {
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key'
    jest.useFakeTimers()
    const resume = ChapChapSession.resume(SESSION_DATA, {
      fetch: () => new Promise<Response>(() => {}),
    } as never)
    const rejected = expect(resume).rejects.toThrow('Session resume timed out')
    try {
      await Promise.resolve()
      await jest.advanceTimersByTimeAsync(10_000)
      await rejected
    } finally {
      jest.useRealTimers()
    }
  })

  it('refreshes an expired stored session before startup resume completes', async () => {
    const test = setup()

    const resumed = await ChapChapSession.resume(SESSION_DATA, {
      fetch: test.fetch,
      onUpdated: test.onUpdated,
      onDeleted: test.onDeleted,
    } as never)

    expect(resumed.session.accessJwt).toBe('fresh-access')
    expect(resumed.session.refreshJwt).toBe('fresh-refresh')
    expect(test.getRefreshCalls()).toBe(1)
    expect(test.onUpdated).toHaveBeenCalledTimes(1)
  })

  it('shares one refresh across five parallel expired requests', async () => {
    const test = setup({expiredRequests: 5})

    const responses = await Promise.all(
      Array.from({length: 5}, () => getStatus(test.session)),
    )

    expect(responses.map(response => response.status)).toEqual([
      200, 200, 200, 200, 200,
    ])
    expect(test.getExpiredAccessRequests()).toBe(5)
    expect(test.getRefreshCalls()).toBe(1)
    expect(test.onUpdated).toHaveBeenCalledTimes(1)
  })

  it.each([
    [400, 400, 'ExpiredToken'],
    [401, 401, 'InvalidToken'],
  ] as const)(
    'returns safe %s refresh failure as %s %s',
    async (refreshStatus, expectedStatus, expectedCode) => {
      const test = setup({refreshStatus})

      const response = await getStatus(test.session)
      const body = await response.json()

      expect(response.status).toBe(expectedStatus)
      expect(body).toEqual({error: expectedCode})
      expect(JSON.stringify(body)).not.toMatch(
        /JWT expired|refresh token expired/i,
      )
      expect(test.getRefreshCalls()).toBe(1)
      expect(test.onDeleted).toHaveBeenCalledTimes(1)
      expect(test.session.destroyed).toBe(true)
    },
  )

  it.each([{refreshStatus: 503}, {refreshNetworkError: true}])(
    'preserves the session when refresh is transiently unavailable: $refreshStatus',
    async options => {
      const test = setup(options)

      const response = await getStatus(test.session)
      const body = await response.json()

      expect(response.status).toBe(503)
      expect(body).toEqual({error: 'UpstreamFailure'})
      expect(test.onDeleted).not.toHaveBeenCalled()
      expect(test.session.destroyed).toBe(false)
    },
  )
})
