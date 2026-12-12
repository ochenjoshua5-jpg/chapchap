jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')

import {didForUser} from './auth'
import {ChapChapSession} from './ChapChapSession'
import {
  failingXrpcCalls,
  getXrpcCalls,
  resetXrpcCalls,
  summarizeXrpcCalls,
} from './request-log'

/**
 * The screen audit.
 *
 * Each screen in the core loop fires a known set of XRPCs on mount. This file
 * replays those sets through the real `fetchHandler` against one fake
 * PostgREST, and asserts that none of them comes back non-2xx or falls through
 * to the 501 branch. That is the difference between "the code looks
 * implemented" and "the screen does not show an error".
 */

const ME = '11111111-1111-4111-8111-111111111111'
const PEER = '22222222-2222-4222-8222-222222222222'
const SCHOOL = '33333333-3333-4333-8333-333333333333'
const NETWORK = 'net-1'
const MY_DID = didForUser(ME)
const PEER_DID = didForUser(PEER)

const PROFILE = {
  id: ME,
  school_id: SCHOOL,
  handle: 'me.naalya.ug',
  display_name: 'Me',
  role: 'student',
  verified: false,
  avatar_path: null,
  description: '',
  created_at: '2026-12-01T00:00:00Z',
}
const PEER_PROFILE = {
  ...PROFILE,
  id: PEER,
  handle: 'grace.naalya.ug',
  display_name: 'Grace',
}

function postRow(overrides: Record<string, any>) {
  return {
    id: 'p1',
    author_id: PEER,
    body: 'hello',
    text: 'hello',
    record: {
      $type: 'app.bsky.feed.post',
      text: 'hello',
      createdAt: '2026-12-10T00:00:00Z',
    },
    feed_topic: 'general',
    root_id: null,
    reply_to_id: null,
    quote_id: null,
    like_count: 0,
    repost_count: 0,
    reply_count: 0,
    created_at: '2026-12-10T00:00:00Z',
    ...overrides,
  }
}

function makeFake() {
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const raw = typeof input === 'string' ? input : String(input)
    const [path0 = '', query = ''] = raw
      .replace(/^https?:\/\/[^/]+/, '')
      .split('?')
    const params = new URLSearchParams(query)
    const ok = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: {'Content-Type': 'application/json'},
      })

    if (path0 === '/auth/v1/user') return ok({id: ME, email: 'me@x.test'})
    if (path0 === '/rest/v1/chapchap_profiles') {
      const idRaw = params.get('id') ?? ''
      if (idRaw.startsWith('eq.')) {
        return ok([PROFILE, PEER_PROFILE].filter(p => p.id === idRaw.slice(3)))
      }
      return ok([PROFILE, PEER_PROFILE])
    }
    if (path0 === '/rest/v1/chapchap_schools')
      return ok([{id: SCHOOL, name: 'Naalya SS', network_id: NETWORK}])
    if (path0 === '/rest/v1/rpc/chapchap_profile_counts')
      return ok([
        {profile_id: ME, followers_count: 1, follows_count: 1, posts_count: 2},
        {
          profile_id: PEER,
          followers_count: 1,
          follows_count: 1,
          posts_count: 1,
        },
      ])
    if (path0 === '/rest/v1/chapchap_posts') return ok([postRow({})])
    if (path0 === '/rest/v1/chapchap_post_likes') return ok([])
    if (path0 === '/rest/v1/chapchap_post_reposts') return ok([])
    if (path0 === '/rest/v1/chapchap_follows') return ok([])
    if (path0 === '/rest/v1/chapchap_blobs') return ok([])
    if (path0 === '/rest/v1/chapchap_notifications') return ok([])
    if (path0 === '/rest/v1/chapchap_preferences') return ok([])
    if (path0 === '/rest/v1/chapchap_chat_declarations') return ok([])
    if (path0.startsWith('/rest/v1/rpc/')) return ok([])
    return ok([])
  }
  return {fetch}
}

function makeSession(fetch: typeof globalThis.fetch) {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'anon'
  return new ChapChapSession(
    {
      accessJwt: 'token',
      refreshJwt: 'refresh',
      did: MY_DID,
      handle: 'me.naalya.ug',
      email: 'me@x.test',
      emailConfirmed: true,
      active: true,
    } as never,
    {fetch} as never,
  )
}

/** The XRPCs each core screen fires, as the screen code issues them. */
const SCREENS: Record<string, [string, string?][]> = {
  Home: [
    ['app.bsky.feed.getTimeline', '?limit=30'],
    ['app.bsky.feed.getTimeline', '?limit=30&cursor=2026-12-10T00:00:00Z'],
    ['app.bsky.actor.getProfile', `?actor=${encodeURIComponent(MY_DID)}`],
    ['app.bsky.actor.getPreferences'],
    ['app.bsky.notification.getUnreadCount'],
  ],
  Explore: [
    ['app.bsky.actor.searchActors', '?q=&limit=50'],
    ['app.bsky.feed.getTimeline', '?limit=30'],
    ['app.bsky.actor.getProfile', `?actor=${encodeURIComponent(MY_DID)}`],
  ],
  Search: [
    ['app.bsky.actor.searchActorsTypeahead', '?q=gr&limit=10'],
    ['app.bsky.actor.searchActors', '?q=grace&limit=25'],
  ],
  Notifications: [
    ['app.bsky.notification.listNotifications', '?limit=50'],
    ['app.bsky.notification.getUnreadCount'],
    ['app.bsky.notification.getPreferences'],
  ],
  /*
   * Not a screen: the calls a signed-in client makes on its own at launch. They
   * are in the audit because a 501 here is invisible - the caller catches it - and
   * yet it is the most common source of console noise and of the "something went
   * wrong" banners that wrap them.
   */
  Launch: [
    ['app.bsky.unspecced.getConfig'],
    ['app.bsky.notification.registerPush'],
    ['app.bsky.notification.unregisterPush'],
  ],
  Profile: [
    ['app.bsky.actor.getProfile', `?actor=${encodeURIComponent(PEER_DID)}`],
    [
      'app.bsky.feed.getAuthorFeed',
      `?actor=${encodeURIComponent(PEER_DID)}&filter=posts_and_author_threads`,
    ],
    [
      'app.bsky.feed.getAuthorFeed',
      `?actor=${encodeURIComponent(PEER_DID)}&filter=posts_with_media`,
    ],
    ['app.bsky.feed.getActorLikes', `?actor=${encodeURIComponent(PEER_DID)}`],
    ['app.bsky.graph.getFollowers', `?actor=${encodeURIComponent(PEER_DID)}`],
    ['app.bsky.graph.getFollows', `?actor=${encodeURIComponent(PEER_DID)}`],
  ],
  Thread: [
    [
      'app.bsky.feed.getPostThread',
      '?uri=at://did:plc:x/app.bsky.feed.post/p1',
    ],
    ['app.bsky.feed.getPosts', '?uris=at://did:plc:x/app.bsky.feed.post/p1'],
  ],
  Composer: [
    ['app.bsky.actor.getProfile', `?actor=${encodeURIComponent(MY_DID)}`],
    [
      'app.bsky.graph.getSuggestedFollowsByActor',
      `?actor=${encodeURIComponent(MY_DID)}`,
    ],
  ],
  /* The post-follow and discovery surfaces, which are what actually 501'd. */
  Suggestions: [
    [
      'app.bsky.graph.getSuggestedFollowsByActor',
      `?actor=${encodeURIComponent(PEER_DID)}`,
    ],
    ['app.bsky.actor.getSuggestions', '?limit=50'],
    ['app.bsky.unspecced.getSuggestedUsers', '?limit=25'],
    ['app.bsky.unspecced.getSuggestedUsersForExplore', '?limit=10'],
    ['app.bsky.unspecced.getSuggestedUsersSkeleton', '?limit=10'],
    ['app.bsky.feed.getSuggestedFeeds'],
  ],
  /* The lists a post or profile opens: quotes, shared followers, mutes. */
  PostDetails: [
    ['app.bsky.feed.getQuotes', '?uri=at://did:plc:x/app.bsky.feed.post/p1'],
    [
      'app.bsky.graph.getKnownFollowers',
      `?actor=${encodeURIComponent(PEER_DID)}`,
    ],
    [
      'app.bsky.graph.getRelationships',
      `?actor=${encodeURIComponent(MY_DID)}&others=${encodeURIComponent(PEER_DID)}`,
    ],
    ['app.bsky.graph.getMutes', '?limit=50'],
  ],
}

describe('core screen audit', () => {
  beforeEach(() => {
    resetXrpcCalls()
    jest.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each(Object.entries(SCREENS))(
    '%s makes no failing call',
    async (screen, calls) => {
      const {fetch} = makeFake()
      const session = makeSession(fetch)

      for (const [nsid, query = ''] of calls) {
        await session.fetchHandler(`/xrpc/${nsid}${query}`, {method: 'GET'})
      }

      const failing = failingXrpcCalls(getXrpcCalls())
      if (failing.length) {
        throw new Error(
          `${screen} made ${failing.length} failing call(s):\n` +
            summarizeXrpcCalls(failing),
        )
      }
      expect(failing).toEqual([])
    },
  )
})
