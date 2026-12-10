jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')

import {type app} from '#/lexicons'

import {didForUser} from './auth'
import {createChapchapData} from './data'
import {feedUri} from './feeds'

const URL = 'https://proj.supabase.co'
const ANON = 'anon'
const TOKEN = 'user-token'
const USER_ID = '11111111-1111-4111-8111-111111111111'
const SCHOOL_ID = 'school-1'
const PROFILE: app.bsky.actor.defs.ProfileViewBasic = {
  $type: 'app.bsky.actor.defs#profileViewBasic',
  did: 'did:plc:user1',
  handle: 'alice.naalyass.ug',
  displayName: 'Alice',
}

type Captured = {method: string; path: string; body?: unknown; token?: string}

function firstBodyRow<T>(call?: Captured): T | undefined {
  return (call?.body as T[] | undefined)?.at(0)
}

function pathOf(input: RequestInfo | URL): string {
  const s = typeof input === 'string' ? input : String(input)
  const m = s.match(/(?:\/rest\/v1|\/auth\/v1)\/[^?]*/)
  return m ? m[0] : s
}
function queryParam(input: RequestInfo | URL, name: string): string | null {
  const s = typeof input === 'string' ? input : String(input)
  const [, query] = s.split('?')
  if (!query) return null
  for (const part of query.split('&')) {
    const [k, v] = part.split('=')
    if (k === name) return v ? decodeURIComponent(v) : ''
  }
  return null
}

function makeFetch() {
  const captured: Captured[] = []
  const posts: Record<string, any> = {}
  const likes: Record<string, boolean> = {}
  const reposts: Record<string, boolean> = {}
  const follows: Record<string, boolean> = {}
  const blobs: Record<string, any> = {}
  let preferences: Record<string, any> = {}

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const path = pathOf(input)
    const method = (init?.method ?? 'GET').toUpperCase()
    const headers = init?.headers
    let token: string | undefined
    if (headers && typeof (headers as any).get === 'function') {
      token = (headers as any).get('authorization')
    } else if (headers && typeof headers === 'object') {
      const key = Object.keys(headers).find(
        k => k.toLowerCase() === 'authorization',
      )
      if (key) token = (headers as Record<string, string>)[key]
    }
    let body: unknown
    if (init?.body) body = JSON.parse(String(init.body))
    captured.push({method, path, body, token})

    const ok = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: {'Content-Type': 'application/json'},
      })

    if (path === '/auth/v1/user' && method === 'GET')
      return ok({id: USER_ID, email: 'alice@example.test'})
    if (path.startsWith('/rest/v1/chapchap_profiles') && method === 'GET') {
      return ok([
        {
          id: USER_ID,
          school_id: SCHOOL_ID,
          handle: 'alice.naalyass.ug',
          display_name: 'Alice',
          role: 'student',
          verified: false,
          created_at: '2026-12-07T00:00:00Z',
        },
      ])
    }
    if (path.startsWith('/rest/v1/chapchap_schools') && method === 'GET') {
      return ok([{id: SCHOOL_ID, network_id: 'net-1'}])
    }
    if (path.startsWith('/rest/v1/chapchap_preferences') && method === 'GET') {
      const rows = Object.entries(preferences).map(([key, value]) => ({
        key,
        value,
      }))
      return ok(rows)
    }
    if (path.startsWith('/rest/v1/chapchap_preferences') && method === 'POST') {
      for (const row of body as any[]) {
        preferences[row.key] = row.value
      }
      return ok([])
    }
    if (path.startsWith('/rest/v1/chapchap_posts') && method === 'GET') {
      const all = Object.values(posts)
      return ok(all)
    }
    if (path.startsWith('/rest/v1/chapchap_posts') && method === 'POST') {
      const ids = (body as any[]).map(row => {
        posts[row.id] = row
        return row.id
      })
      return ok(ids.map(id => ({id})))
    }
    if (path.startsWith('/rest/v1/chapchap_posts') && method === 'PATCH') {
      const id = queryParam(input, 'id')?.replace('eq.', '')
      if (id && posts[id]) Object.assign(posts[id], body)
      return ok([{id}])
    }
    if (path.startsWith('/rest/v1/chapchap_posts') && method === 'DELETE') {
      const id = queryParam(input, 'id')?.replace('eq.', '')
      if (id) delete posts[id]
      return ok([{id}])
    }
    if (path.startsWith('/rest/v1/chapchap_post_likes') && method === 'GET') {
      const rows = Object.entries(likes).map(([k, v]) => ({
        post_id: k,
        created_at: '2026-12-07T00:00:00Z',
      }))
      return ok(rows)
    }
    if (path.startsWith('/rest/v1/chapchap_post_likes') && method === 'POST') {
      for (const row of body as any[]) likes[row.post_id] = true
      return ok([])
    }
    if (
      path.startsWith('/rest/v1/chapchap_post_likes') &&
      method === 'DELETE'
    ) {
      const postId = queryParam(input, 'post_id')?.replace('eq.', '')
      delete likes[postId ?? '']
      return ok([])
    }
    if (path.startsWith('/rest/v1/chapchap_post_reposts') && method === 'GET') {
      return ok(
        Object.entries(reposts).map(([k, v]) => ({
          post_id: k,
          created_at: '2026-12-07T00:00:00Z',
        })),
      )
    }
    if (
      path.startsWith('/rest/v1/chapchap_post_reposts') &&
      method === 'POST'
    ) {
      for (const row of body as any[]) reposts[row.post_id] = true
      return ok([])
    }
    if (
      path.startsWith('/rest/v1/chapchap_post_reposts') &&
      method === 'DELETE'
    ) {
      const postId = queryParam(input, 'post_id')?.replace('eq.', '')
      delete reposts[postId ?? '']
      return ok([])
    }
    if (path.startsWith('/rest/v1/chapchap_follows') && method === 'GET') {
      return ok([])
    }
    if (path.startsWith('/rest/v1/chapchap_follows') && method === 'POST') {
      for (const row of body as any[]) follows[row.followed_id] = true
      return ok([])
    }
    if (path.startsWith('/rest/v1/chapchap_follows') && method === 'DELETE') {
      const followed = queryParam(input, 'followed_id')?.replace('eq.', '')
      delete follows[followed ?? '']
      return ok([])
    }
    if (
      path.startsWith('/rest/v1/chapchap_notifications') &&
      method === 'POST'
    ) {
      return ok([])
    }
    if (
      path.startsWith('/rest/v1/chapchap_notifications') &&
      method === 'GET'
    ) {
      return ok([])
    }
    if (
      path.startsWith('/rest/v1/chapchap_notifications') &&
      method === 'PATCH'
    ) {
      return ok([])
    }
    if (path.startsWith('/rest/v1/chapchap_blobs') && method === 'POST') {
      for (const row of body as any[]) blobs[row.path] = row
      return ok([])
    }
    return new Response('not found', {status: 404})
  }
  return {
    fetch,
    captured,
    posts,
    likes,
    reposts,
    follows,
    blobs,
    preferences: () => preferences,
  }
}

/**
 * A guest is an anonymous auth user with no profile row: the migration-009
 * policies, not the client, are what scope its reads, so this mock returns the
 * network's profiles for an unfiltered profiles read and nothing for the
 * guest's own profile id.
 */
const GUEST_ID = '99999999-9999-4999-8999-999999999999'
const ALICE_ID = '22222222-2222-4222-8222-222222222222'

function makeGuestFetch() {
  const captured: Captured[] = []
  const profile = {
    id: ALICE_ID,
    school_id: SCHOOL_ID,
    handle: 'alice.naalyass.ug',
    display_name: 'Alice',
    role: 'student',
    verified: false,
    created_at: '2026-12-07T00:00:00Z',
  }
  const post = {
    id: 'post-1',
    author_id: ALICE_ID,
    body: 'Hello from the network',
    text: 'Hello from the network',
    record: null,
    feed_topic: 'general',
    root_id: null,
    reply_to_id: null,
    quote_id: null,
    like_count: 2,
    repost_count: 0,
    reply_count: 0,
    created_at: '2026-12-07T10:00:00Z',
  }

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const path = pathOf(input)
    const method = (init?.method ?? 'GET').toUpperCase()
    const headers = init?.headers
    let token: string | undefined
    if (headers && typeof (headers as any).get === 'function') {
      token = (headers as any).get('authorization')
    }
    let body: unknown
    if (init?.body) body = JSON.parse(String(init.body))
    captured.push({method, path, body, token})
    const ok = (data: unknown) =>
      new Response(JSON.stringify(data), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      })

    if (path === '/auth/v1/user' && method === 'GET') {
      return ok({id: GUEST_ID, is_anonymous: true})
    }
    if (path.startsWith('/rest/v1/chapchap_profiles') && method === 'GET') {
      // The guest reads the network through RLS; the enrolled profile of Alice
      // is what a scoped read returns, and the guest's own id returns nothing.
      const own = queryParam(input, 'id')
      if (own === `eq.${GUEST_ID}`) return ok([])
      return ok([profile])
    }
    if (path.startsWith('/rest/v1/chapchap_schools') && method === 'GET') {
      return ok([{id: SCHOOL_ID, name: 'Naalya SS', network_id: 'net-1'}])
    }
    if (path.startsWith('/rest/v1/chapchap_posts') && method === 'GET') {
      return ok([post])
    }
    if (path.startsWith('/rest/v1/chapchap_post_likes') && method === 'GET') {
      return ok([])
    }
    if (path.startsWith('/rest/v1/chapchap_post_reposts') && method === 'GET') {
      return ok([])
    }
    if (
      path.startsWith('/rest/v1/chapchap_notifications') &&
      method === 'GET'
    ) {
      return ok([])
    }
    return new Response('not found', {status: 404})
  }
  return {fetch, captured}
}

const POST_RECORD: app.bsky.feed.post.Main = {
  $type: 'app.bsky.feed.post',
  text: 'Hello ChapChap',
  createdAt: '2026-12-07T10:00:00Z',
}

describe('ChapChap Supabase data layer', () => {
  it('getPreferences and putPreferences round-trip', async () => {
    const m = makeFetch()
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    const prefs: app.bsky.actor.defs.Preferences = [
      {$type: 'app.bsky.actor.defs#savedFeedsPrefV2', items: []},
    ]
    await data.putPreferences(TOKEN, {preferences: prefs})
    const postCall = m.captured.find(
      c => c.path.includes('chapchap_preferences') && c.method === 'POST',
    )
    expect(postCall).toBeTruthy()
    const got = await data.getPreferences(TOKEN)
    expect(got.preferences.length).toBe(1)
  })

  it('creates, reads, likes, reposts, follows, and deletes records', async () => {
    const m = makeFetch()
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)

    const created = await data.createRecord(
      {collection: 'app.bsky.feed.post', record: POST_RECORD},
      TOKEN,
    )
    expect(created.uri).toMatch(
      new RegExp(`^at://${didForUser(USER_ID)}/app.bsky.feed.post/`),
    )
    expect(created.cid).toBeTruthy()
    const postId = created.uri.split('/').pop()!
    const postCall = m.captured.find(
      c => c.path.includes('chapchap_posts') && c.method === 'POST',
    )
    expect(firstBodyRow<{text: string}>(postCall)?.text).toBe('Hello ChapChap')
    expect(postCall?.token).toBe(`Bearer ${TOKEN}`)

    // getPosts
    const got = await data.getPosts({uris: [created.uri]}, TOKEN)
    expect(got.posts.length).toBe(1)
    const fetchedPost = got.posts.at(0)
    expect(fetchedPost?.record.text).toBe('Hello ChapChap')
    expect(fetchedPost?.author.handle).toBe('alice.naalyass.ug')
    expect(fetchedPost?.viewer?.like).toBeUndefined()
    expect(fetchedPost?.viewer?.repost).toBeUndefined()

    // like
    const likeRecord: app.bsky.feed.like.Main = {
      $type: 'app.bsky.feed.like',
      subject: {
        uri: created.uri as app.bsky.feed.like.Main['subject']['uri'],
        cid: created.cid,
      },
      createdAt: '2026-12-07T10:01:00Z',
    }
    await data.createRecord(
      {collection: 'app.bsky.feed.like', record: likeRecord},
      TOKEN,
    )
    const likeCall = m.captured.find(
      c => c.path.includes('chapchap_post_likes') && c.method === 'POST',
    )
    expect(likeCall).toBeTruthy()

    const got2 = await data.getPosts({uris: [created.uri]}, TOKEN)
    expect(got2.posts.at(0)?.viewer?.like).toBeTruthy()

    // unlike
    await data.deleteRecord(
      {collection: 'app.bsky.feed.like', rkey: created.uri.split('/').pop()!},
      TOKEN,
    )
    const delCall = m.captured.find(
      c => c.path.includes('chapchap_post_likes') && c.method === 'DELETE',
    )
    expect(delCall).toBeTruthy()

    // repost
    const repostRecord: app.bsky.feed.repost.Main = {
      $type: 'app.bsky.feed.repost',
      subject: {
        uri: created.uri as app.bsky.feed.repost.Main['subject']['uri'],
        cid: created.cid,
      },
      createdAt: '2026-12-07T10:02:00Z',
    }
    await data.createRecord(
      {collection: 'app.bsky.feed.repost', record: repostRecord},
      TOKEN,
    )
    const got3 = await data.getPosts({uris: [created.uri]}, TOKEN)
    expect(got3.posts.at(0)?.viewer?.repost).toBeTruthy()

    // follow
    const followRecord: app.bsky.graph.follow.Main = {
      $type: 'app.bsky.graph.follow',
      subject: 'did:plc:bob',
      createdAt: '2026-12-07T10:03:00Z',
    }
    await data.createRecord(
      {collection: 'app.bsky.graph.follow', record: followRecord},
      TOKEN,
    )
    const followCall = m.captured.find(
      c => c.path.includes('chapchap_follows') && c.method === 'POST',
    )
    expect(firstBodyRow<{followed_id: string}>(followCall)?.followed_id).toBe(
      'did:plc:bob',
    )

    // delete own post
    await data.deleteRecord(
      {collection: 'app.bsky.feed.post', rkey: created.uri.split('/').pop()!},
      TOKEN,
    )
    const postDel = m.captured.find(
      c => c.path.includes('chapchap_posts') && c.method === 'DELETE',
    )
    expect(postDel).toBeTruthy()
  })

  it('rejects unknown custom feeds before querying posts', async () => {
    const m = makeFetch()
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)

    await expect(
      data.getFeed({feed: feedUri('unknown-feed')}, TOKEN),
    ).rejects.toThrow('NotFound')
    expect(m.captured).toEqual([])
  })

  it('getTimeline returns posts from the same network', async () => {
    const m = makeFetch()
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    const tl = await data.getTimeline({}, TOKEN)
    expect(Array.isArray(tl.feed)).toBe(true)
    const schoolCall = m.captured.find(c => c.path.includes('chapchap_schools'))
    expect(schoolCall).toBeTruthy()
  })

  it('getProfile returns the profile with school/role labels', async () => {
    const m = makeFetch()
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    const view = await data.getProfile({actor: 'alice.naalyass.ug'}, TOKEN)
    expect(view.handle).toBe('alice.naalyass.ug')
    expect(view.did).toBe(didForUser(USER_ID))
    const schoolCall = m.captured.find(c => c.path.includes('chapchap_schools'))
    expect(schoolCall).toBeTruthy()
  })

  it('searchActorsTypeahead filters by handle', async () => {
    const m = makeFetch()
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    const res = await data.searchActorsTypeahead(
      {term: 'alice', limit: 5},
      TOKEN,
    )
    expect(res.actors.length).toBeGreaterThan(0)
    expect(res.actors[0].handle).toBe('alice.naalyass.ug')
  })

  it('listNotifications and getUnreadCount round-trip', async () => {
    const m = makeFetch()
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    const listed = await data.listNotifications({limit: 10}, TOKEN)
    expect(Array.isArray(listed.notifications)).toBe(true)
    const count = await data.getUnreadCount({}, TOKEN)
    expect(typeof count.count).toBe('number')
    await data.updateSeen({seenAt: '2026-12-07T10:00:00Z'}, TOKEN)
  })

  it('uploadBlob stores base64 bytes and returns a blob ref', async () => {
    const m = makeFetch()
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    const bytes = new Uint8Array([1, 2, 3, 4])
    const blob = await data.uploadBlob(TOKEN, {
      body: bytes as unknown as ArrayBuffer,
      type: 'image/png',
    })
    // `com.atproto.repo.uploadBlob` returns `{blob}`; callers read `res.blob`.
    expect(blob.data.blob.$type).toBe('blob')
    expect(blob.data.blob.mimeType).toBe('image/png')
    expect(blob.data.blob.size).toBe(4)
    const up = m.captured.find(
      c => c.path.includes('chapchap_blobs') && c.method === 'POST',
    )
    const uploadedBlob = firstBodyRow<{
      bytes: string
      size: number
      owner_id: string
      path: string
    }>(up)
    expect(uploadedBlob?.bytes).toBe('AQIDBA==')
    expect(uploadedBlob?.size).toBe(4)
    expect(uploadedBlob?.owner_id).toBe(USER_ID)
    expect(uploadedBlob?.path).toMatch(
      new RegExp(`^${USER_ID}/[a-f0-9]{64}\\.png$`),
    )
  })

  describe('guest sessions', () => {
    it('reads the network timeline without a profile', async () => {
      const m = makeGuestFetch()
      globalThis.fetch = m.fetch as any
      const data = createChapchapData(URL, ANON)

      const tl = await data.getTimeline({}, 'guest-token')
      expect(tl.feed).toHaveLength(1)
      expect(tl.feed[0].post.author.handle).toBe('alice.naalyass.ug')
      // Both `$type`s are load-bearing: the client validates the post view and
      // silently drops the item when the record type is missing.
      expect(tl.feed[0].post.record.$type).toBe('app.bsky.feed.post')
      expect(tl.feed[0].post.viewer?.$type).toBe(
        'app.bsky.feed.defs#viewerState',
      )
      expect(tl.feed[0].post.viewer?.like).toBeUndefined()
      // No like/repost lookup is made for an actor id the guest does not have.
      expect(m.captured.some(c => c.path.includes('chapchap_post_likes'))).toBe(
        false,
      )
    })

    it('reads network profiles but has no profile of its own', async () => {
      const m = makeGuestFetch()
      globalThis.fetch = m.fetch as any
      const data = createChapchapData(URL, ANON)

      const view = await data.getProfile(
        {actor: 'alice.naalyass.ug'},
        'guest-token',
      )
      expect(view.handle).toBe('alice.naalyass.ug')
      expect(view.did).toBe(didForUser(ALICE_ID))
      expect(view.viewer?.following).toBeUndefined()

      // No row of its own: the profile screen stands in for this case rather
      // than the data layer inventing an actor that does not exist.
      await expect(
        data.getProfile({actor: didForUser(GUEST_ID)}, 'guest-token'),
      ).rejects.toThrow('NotFound')
    })

    it('returns empty preferences and notifications instead of failing', async () => {
      const m = makeGuestFetch()
      globalThis.fetch = m.fetch as any
      const data = createChapchapData(URL, ANON)

      // The new-account defaults, including the saved feeds pref, so the client
      // never runs its first-run migration (which would be a guest write).
      const prefs = await data.getPreferences('guest-token')
      expect(prefs.preferences).toHaveLength(1)
      expect(prefs.preferences[0].$type).toBe(
        'app.bsky.actor.defs#savedFeedsPrefV2',
      )
      const listed = await data.listNotifications({limit: 10}, 'guest-token')
      expect(listed.notifications).toEqual([])
      await expect(data.getUnreadCount({}, 'guest-token')).resolves.toEqual({
        count: 0,
      })
    })

    it('never reaches a write endpoint', async () => {
      const m = makeGuestFetch()
      globalThis.fetch = m.fetch as any
      const data = createChapchapData(URL, ANON)

      await expect(
        data.createRecord(
          {collection: 'app.bsky.feed.post', record: POST_RECORD},
          'guest-token',
        ),
      ).rejects.toThrow(
        'Guests can only browse. Create an account to post, like and follow.',
      )
      expect(
        m.captured.some(
          c => c.method !== 'GET' && !c.path.startsWith('/auth/'),
        ),
      ).toBe(false)
      // Marking notifications seen is a write too, so it stays local.
      await expect(
        data.updateSeen({seenAt: '2026-12-07T10:00:00Z'}, 'guest-token'),
      ).resolves.toEqual({})
    })
  })
})
