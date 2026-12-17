jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')

import {app} from '#/lexicons'
import {feedUri} from './feeds'
import {ChapChapSession, parseXrpcParams} from './ChapChapSession'

function createSession(fetch: typeof globalThis.fetch = globalThis.fetch) {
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

describe('ChapChapSession stub XRPC handling', () => {
  let warn: jest.SpyInstance

  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warn.mockRestore()
  })

  it('returns an empty labeler service list without network routing', async () => {
    const session = createSession()
    const response = await callXrpc(
      session,
      'app.bsky.labeler.getServices?dids=did%3Aplc%3Aaaaaaaaaaaaaaaaaaaaaaaaa',
    )
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({views: []})
  })

  it('answers unimplemented methods with 501 MethodNotImplemented', async () => {
    const session = createSession()

    // `graph.getList` backs list screens and has no Supabase table yet.
    const res = await callXrpc(session, 'app.bsky.graph.getList')

    expect(res.status).toBe(501)
    await expect(res.json()).resolves.toEqual({
      error: 'MethodNotImplemented',
      message: 'app.bsky.graph.getList',
    })
  })

  it('identifies the missing method in the response body', async () => {
    const session = createSession()

    // `com.atproto.repo.applyWrites` is implemented now (see
    // apply-writes.test.ts), so the unimplemented list no longer includes it.
    for (const nsid of [
      'app.bsky.graph.getStarterPack',
      'app.bsky.graph.getList',
    ]) {
      const res = await callXrpc(session, nsid)
      expect(res.status).toBe(501)
      await expect(res.json()).resolves.toMatchObject({
        error: 'MethodNotImplemented',
        message: nsid,
      })
    }
  })

  it('serves metadata for a ChapChap-owned feed screen', async () => {
    const session = createSession()
    const feed = feedUri('all-naalya')

    const response = await callXrpc(
      session,
      `app.bsky.feed.getFeedGenerator?feed=${encodeURIComponent(feed)}`,
    )

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.view.uri).toBe(feed)
    expect(body.view.$type).toBe('app.bsky.feed.defs#generatorView')
    expect(app.bsky.feed.defs.generatorView.$validate(body.view)).toBe(
      body.view,
    )

    const unknown = await callXrpc(
      session,
      `app.bsky.feed.getFeedGenerator?feed=${encodeURIComponent(feedUri('unknown'))}`,
    )
    expect(unknown.status).toBe(404)
    await expect(unknown.json()).resolves.toMatchObject({error: 'NotFound'})
  })

  it('serves no-restrictions age assurance responses', async () => {
    const session = createSession()

    const config = await callXrpc(session, 'app.bsky.ageassurance.getConfig')
    expect(config.status).toBe(200)
    const configBody = await config.json()
    expect(
      app.bsky.ageassurance.defs.config.$validate(configBody),
    ).toMatchObject({regions: []})

    const state = await callXrpc(session, 'app.bsky.ageassurance.getState')
    await expect(state.json()).resolves.toEqual({
      state: {status: 'unknown', access: 'full'},
      metadata: {},
    })

    const begin = await callXrpc(session, 'app.bsky.ageassurance.begin', {
      method: 'POST',
      body: JSON.stringify({email: 'student@example.test', language: 'en'}),
    })
    await expect(begin.json()).resolves.toEqual({
      status: 'unknown',
      access: 'full',
    })
  })

  it('returns valid empty feed discovery responses rather than 501', async () => {
    const session = createSession()

    const suggested = await callXrpc(
      session,
      'app.bsky.unspecced.getSuggestedFeeds',
    )
    expect(suggested.status).toBe(200)
    expect(await suggested.json()).toEqual({feeds: []})

    const popular = await callXrpc(
      session,
      'app.bsky.unspecced.getPopularFeedGenerators',
      {method: 'GET'},
    )
    expect(popular.status).toBe(200)
    expect(await popular.json()).toEqual({feeds: []})
  })

  it('serves feed and notification screen reads with successful empty payloads', async () => {
    const fetch: typeof globalThis.fetch = async input => {
      const url = String(input)
      if (url.includes('/auth/v1/user')) {
        return new Response(
          JSON.stringify({
            id: '11111111-1111-4111-8111-111111111111',
            is_anonymous: true,
          }),
          {status: 200, headers: {'Content-Type': 'application/json'}},
        )
      }
      if (url.includes('/rest/v1/rpc/chapchap_following_posts')) {
        return new Response('[]', {
          status: 200,
          headers: {'Content-Type': 'application/json'},
        })
      }
      if (
        url.includes('/rest/v1/rpc/chapchap_guest_school') ||
        url.includes('/rest/v1/rpc/chapchap_guest_network')
      ) {
        return new Response('null', {
          status: 200,
          headers: {'Content-Type': 'application/json'},
        })
      }
      if (url.includes('/rest/v1/chapchap_profiles')) {
        return new Response('[]', {
          status: 200,
          headers: {'Content-Type': 'application/json'},
        })
      }
      if (url.includes('/rest/v1/chapchap_schools')) {
        return new Response('[]', {
          status: 200,
          headers: {'Content-Type': 'application/json'},
        })
      }
      throw new Error(`Unexpected test request: ${url}`)
    }
    const session = createSession(fetch)
    const calls: Array<[string, RequestInit | undefined, unknown]> = [
      ['app.bsky.feed.getTimeline', undefined, {feed: []}],
      [
        'app.bsky.notification.listNotifications?reasons=reply',
        undefined,
        {notifications: []},
      ],
      [
        'app.bsky.notification.getGroupedNotifications',
        undefined,
        {groups: [], relatedViews: []},
      ],
      ['app.bsky.notification.getUnreadCount', undefined, {count: 0}],
      [
        'app.bsky.notification.updateSeen',
        {
          method: 'POST',
          body: JSON.stringify({seenAt: '2026-12-11T10:00:00Z'}),
        },
        {},
      ],
    ]

    for (const [nsid, init, body] of calls) {
      const response = await session.fetchHandler(`/xrpc/${nsid}`, init)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(body)
    }
  })

  it('parses single and repeated array XRPC query parameters as arrays', () => {
    expect(
      parseXrpcParams(
        '/xrpc/app.bsky.actor.getProfiles?actors=alice&members=a&members=b&reasons=reply&uris=one&feeds=feed',
      ).params,
    ).toEqual({
      actors: ['alice'],
      members: ['a', 'b'],
      reasons: ['reply'],
      uris: ['one'],
      feeds: ['feed'],
    })
    expect(
      parseXrpcParams('/xrpc/app.bsky.actor.getProfiles', {
        method: 'POST',
        body: JSON.stringify({actors: ['alice']}),
      }).params,
    ).toEqual({actors: ['alice']})
  })

  /*
   * Push registration is accepted and forgotten, not refused.
   *
   * It used to answer 501. That is technically honest - there is no push service
   * here - but the client calls it on every launch for every signed-in user, so a
   * 501 meant an error in the console and a retry on every start, for something
   * the user can do nothing about. Accepting the token and dropping it is the
   * answer that matches what the backend can actually do.
   */
  it('accepts push registration instead of refusing it', async () => {
    const session = createSession()

    for (const nsid of [
      'app.bsky.notification.registerPush',
      'app.bsky.notification.unregisterPush',
    ]) {
      const res = await callXrpc(session, nsid, {
        method: 'POST',
        body: JSON.stringify({}),
      })
      expect({nsid, status: res.status}).toEqual({nsid, status: 200})
    }
  })

  it('still refuses a genuinely unimplemented method', async () => {
    // The 501 branch itself must keep working: this is the guard against a
    // catch-all being added that makes every endpoint look implemented.
    const session = createSession()
    const res = await callXrpc(session, 'app.bsky.graph.getLists')
    expect(res.status).toBe(501)
    await expect(res.json()).resolves.toMatchObject({
      error: 'MethodNotImplemented',
    })
  })

  it('warns once per unimplemented method per session', async () => {
    const session = createSession()

    await callXrpc(session, 'app.bsky.graph.getLists')
    await callXrpc(session, 'app.bsky.graph.getLists')
    // Direct conversations are implemented; group chat remains out of scope.
    await callXrpc(session, 'chat.bsky.group.createGroup')

    const messages = warn.mock.calls.map(args => String(args[0]))
    const listWarnings = messages.filter(m =>
      m.includes('app.bsky.graph.getLists'),
    )
    const chatWarnings = messages.filter(m =>
      m.includes('chat.bsky.group.createGroup'),
    )

    expect(listWarnings).toHaveLength(1)
    expect(chatWarnings).toHaveLength(1)
  })
})
