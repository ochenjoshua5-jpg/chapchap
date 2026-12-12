jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')

import {app, chat} from '#/lexicons'
import {ChapChapSession} from './ChapChapSession'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const PROFILE_ID = '22222222-2222-4222-8222-222222222222'

/*
 * Minimal PostgREST stand-in for the two endpoints the preference engine
 * touches: the auth user lookup and the preference table. The table is a real
 * in-memory row so a write followed by a read proves the round trip, including
 * the partial merge that `putPreferencesV2` relies on.
 */
function makeFetch({
  isGuest = false,
  hasProfile = true,
}: {
  isGuest?: boolean
  hasProfile?: boolean
} = {}) {
  const rows = new Map<string, Record<string, unknown>>()
  const requests: {path: string; method: string; body: unknown}[] = []

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const raw = typeof input === 'string' ? input : String(input)
    const [beforeQuery = '', query = ''] = raw.split('?')
    const path = beforeQuery.replace(/^https?:\/\/[^/]+/, '')
    const params = new Map<string, string>()
    for (const part of query.split('&')) {
      if (!part) continue
      const [k, v] = part.split('=')
      params.set(k, v ? decodeURIComponent(v) : '')
    }
    const method = (init?.method ?? 'GET').toUpperCase()
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    requests.push({path, method, body})

    const ok = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: {'Content-Type': 'application/json'},
      })

    if (path === '/auth/v1/user') {
      return ok({
        id: USER_ID,
        ...(isGuest ? {is_anonymous: true} : {}),
      })
    }

    if (path === '/rest/v1/chapchap_profiles') {
      if (!hasProfile) return ok([])
      return ok([
        {
          id: PROFILE_ID,
          handle: 'tester.chapchap.app',
          display_name: 'Tester',
          school_id: '33333333-3333-4333-8333-333333333333',
        },
      ])
    }

    if (path === '/rest/v1/chapchap_notification_preferences') {
      if (method === 'GET') {
        const id = params.get('profile_id')?.replace('eq.', '')
        const row = id ? rows.get(id) : undefined
        if (!row) return ok([])
        const select = params.get('select') ?? ''
        // PostgREST returns only the requested columns; mirror that so a
        // handler that asks for the wrong one fails here.
        const projected: Record<string, unknown> = {}
        for (const column of select.split(',')) {
          if (column in row) projected[column] = row[column]
        }
        return ok([projected])
      }
      if (method === 'POST') {
        for (const incoming of body as Record<string, unknown>[]) {
          const id = String(incoming.profile_id)
          rows.set(id, {...rows.get(id), ...incoming})
        }
        return ok([], 201)
      }
    }

    return ok({message: `unhandled ${method} ${path}`}, 404)
  }

  return {fetch, rows, requests}
}

function createSession(fetch: typeof globalThis.fetch) {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key'

  return new ChapChapSession(
    {
      accessJwt: 'test-access-token',
      refreshJwt: 'test-refresh-token',
      did: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa',
      handle: 'tester.chapchap.app',
      email: 'tester@example.com',
      emailConfirmed: true,
      active: true,
    } as never,
    {fetch} as never,
  )
}

function callXrpc(
  session: ChapChapSession,
  nsid: string,
  init: RequestInit = {},
) {
  return session.fetchHandler(`/xrpc/${nsid}`, {
    method: 'GET',
    headers: {'content-type': 'application/json'},
    ...init,
  })
}

describe('notification preferences XRPCs', () => {
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('answers getPreferences with lexicon-valid defaults before any write', async () => {
    const {fetch} = makeFetch()
    const session = createSession(fetch)

    const res = await callXrpc(session, 'app.bsky.notification.getPreferences')
    expect(res.status).toBe(200)

    const body = await res.json()
    // The settings screen reads every field; validation is what proves the
    // default is a complete preferences object and not a partial one.
    expect(
      app.bsky.notification.defs.preferences.$validate(body.preferences),
    ).toBe(body.preferences)
  })

  it('persists a partial putPreferencesV2 update and merges later updates', async () => {
    const {fetch, rows} = makeFetch()
    const session = createSession(fetch)
    const all = app.bsky.notification.defs.preferences

    const first = await callXrpc(
      session,
      'app.bsky.notification.putPreferencesV2',
      {
        method: 'POST',
        body: JSON.stringify({
          like: {list: false, push: true, include: 'follows'},
        }),
      },
    )
    expect(first.status).toBe(200)
    const firstBody = await first.json()
    expect(all.$validate(firstBody.preferences)).toBe(firstBody.preferences)
    expect(firstBody.preferences.like).toEqual({
      list: false,
      push: true,
      include: 'follows',
    })
    // Fields the update did not mention keep their defaults.
    expect(firstBody.preferences.reply.list).toBe(true)

    const second = await callXrpc(
      session,
      'app.bsky.notification.putPreferencesV2',
      {
        method: 'POST',
        body: JSON.stringify({
          reply: {list: false, push: false, include: 'all'},
        }),
      },
    )
    const secondBody = await second.json()
    expect(all.$validate(secondBody.preferences)).toBe(secondBody.preferences)
    // The earlier change survived the second partial write.
    expect(secondBody.preferences.like).toEqual({
      list: false,
      push: true,
      include: 'follows',
    })
    expect(secondBody.preferences.reply.list).toBe(false)

    // And a fresh read sees exactly what is stored.
    const read = await callXrpc(session, 'app.bsky.notification.getPreferences')
    const readBody = await read.json()
    expect(readBody.preferences).toEqual(secondBody.preferences)
    expect(rows.get(PROFILE_ID)).toBeDefined()
  })

  it('answers chat getPreferences and putPreferences with the chat shape', async () => {
    const {fetch} = makeFetch()
    const session = createSession(fetch)
    const chatPrefs = chat.bsky.notification.defs.preferences

    const get = await callXrpc(session, 'chat.bsky.notification.getPreferences')
    expect(get.status).toBe(200)
    const getBody = await get.json()
    expect(chatPrefs.$validate(getBody.preferences)).toBe(getBody.preferences)

    const put = await callXrpc(
      session,
      'chat.bsky.notification.putPreferences',
      {
        method: 'POST',
        body: JSON.stringify({chatRequest: {push: true, include: 'follows'}}),
      },
    )
    const putBody = await put.json()
    expect(chatPrefs.$validate(putBody.preferences)).toBe(putBody.preferences)
    expect(putBody.preferences.chatRequest).toEqual({
      push: true,
      include: 'follows',
    })
  })

  it('gives guests defaults on read and refuses their writes', async () => {
    const {fetch, rows} = makeFetch({isGuest: true, hasProfile: false})
    const session = createSession(fetch)

    const read = await callXrpc(session, 'app.bsky.notification.getPreferences')
    expect(read.status).toBe(200)
    const readBody = await read.json()
    expect(
      app.bsky.notification.defs.preferences.$validate(readBody.preferences),
    ).toBe(readBody.preferences)

    const chatRead = await callXrpc(
      session,
      'chat.bsky.notification.getPreferences',
    )
    expect(chatRead.status).toBe(200)

    const write = await callXrpc(
      session,
      'app.bsky.notification.putPreferencesV2',
      {
        method: 'POST',
        body: JSON.stringify({
          like: {list: false, push: false, include: 'all'},
        }),
      },
    )
    expect(write.status).toBeGreaterThanOrEqual(400)
    // Nothing was persisted for a guest.
    expect(rows.size).toBe(0)
  })

  /*
   * Registering a device is accepted and dropped.
   *
   * The point of keeping it out of this suite's way is that the notification
   * settings screen must not depend on push: there is no push service here, and a
   * 501 on every launch was noise the user could not act on. What must stay true
   * is that registration never *fails* and never leaks into the preference reads.
   */
  it('accepts push registration and leaves the preference reads alone', async () => {
    const {fetch} = makeFetch()
    const session = createSession(fetch)

    const res = await callXrpc(session, 'app.bsky.notification.registerPush', {
      method: 'POST',
      body: JSON.stringify({
        serviceDid: 'did:web:chapchap.app',
        token: 'x',
        platform: 'ios',
        appId: 'app',
      }),
    })
    expect(res.status).toBe(200)

    // The settings screen's own two reads are unaffected by registration.
    const prefs = await callXrpc(
      session,
      'app.bsky.notification.getPreferences',
    )
    expect(prefs.status).toBe(200)
  })

  it('serves empty-but-valid activity subscriptions', async () => {
    const {fetch} = makeFetch()
    const session = createSession(fetch)

    const list = await callXrpc(
      session,
      'app.bsky.notification.listActivitySubscriptions',
    )
    expect(list.status).toBe(200)
    await expect(list.json()).resolves.toEqual({subscriptions: []})

    const put = await callXrpc(
      session,
      'app.bsky.notification.putActivitySubscription',
      {
        method: 'POST',
        body: JSON.stringify({
          subject: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa',
          activitySubscription: {post: true, reply: false},
        }),
      },
    )
    expect(put.status).toBe(200)
  })
})
