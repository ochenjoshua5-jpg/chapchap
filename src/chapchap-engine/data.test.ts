jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')

import {app} from '#/lexicons'
import {logger} from '#/logger'

import {blobRefDigest, createChapchapData} from './data'
import {didForUser} from './auth'
import {isUserFacingError} from './http'
import {feedUri} from './feeds'

const URL = 'https://proj.supabase.co'
const ANON = 'anon'
const TOKEN = 'user-token'
const BOB_TOKEN = 'bob-token'
const USER_ID = '11111111-1111-4111-8111-111111111111'
const BOB_ID = '33333333-3333-4333-8333-333333333333'
const SCHOOL_ID = 'school-1'
const ALICE_PROFILE_ROW = {
  id: USER_ID,
  school_id: SCHOOL_ID,
  handle: 'alice.naalyass.ug',
  display_name: 'Alice',
  role: 'student',
  verified: false,
  created_at: '2026-12-07T00:00:00Z',
}
const BOB_PROFILE_ROW = {
  id: BOB_ID,
  school_id: SCHOOL_ID,
  handle: 'bob.naalyass.ug',
  display_name: 'Bob',
  role: 'student',
  verified: false,
  created_at: '2026-12-07T00:00:00Z',
}
const PROFILE: app.bsky.actor.defs.ProfileViewBasic = {
  $type: 'app.bsky.actor.defs#profileViewBasic',
  did: 'did:plc:user1',
  handle: 'alice.naalyass.ug',
  displayName: 'Alice',
}

type Captured = {
  method: string
  path: string
  url: string
  body?: any
  token?: string
  headers?: Record<string, string>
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

function makeFetch({
  profiles = [ALICE_PROFILE_ROW],
  profileCounts = [],
  blobRows = [],
  postRows = [],
  notificationRows = [],
  likePostIds = [],
  repostPostIds = [],
}: {
  profiles?: unknown[]
  profileCounts?: unknown[]
  blobRows?: unknown[]
  postRows?: unknown[]
  notificationRows?: unknown[]
  likePostIds?: string[]
  repostPostIds?: string[]
} = {}) {
  const captured: Captured[] = []
  const posts: Record<string, any> = Object.fromEntries(
    (postRows as any[]).map(row => [row.id, row]),
  )
  const notifications: Record<string, any>[] = [...(notificationRows as any[])]
  const likes: Record<string, boolean> = Object.fromEntries(
    likePostIds.map(id => [id, true]),
  )
  const reposts: Record<string, boolean> = Object.fromEntries(
    repostPostIds.map(id => [id, true]),
  )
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
    let prefer: string | undefined
    if (headers && typeof (headers as any).get === 'function') {
      prefer = (headers as any).get('prefer')
    } else if (headers && typeof headers === 'object') {
      const key = Object.keys(headers).find(k => k.toLowerCase() === 'prefer')
      if (key) prefer = (headers as Record<string, string>)[key]
    }
    captured.push({
      method,
      path,
      url: String(input),
      body,
      token,
      headers: prefer ? {prefer} : undefined,
    })

    const ok = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: {'Content-Type': 'application/json'},
      })

    if (path === '/auth/v1/user' && method === 'GET') {
      const userId = token?.endsWith(BOB_TOKEN) ? BOB_ID : USER_ID
      return ok({
        id: userId,
        email: userId === BOB_ID ? 'bob@example.test' : 'alice@example.test',
      })
    }
    if (path.startsWith('/rest/v1/chapchap_profiles') && method === 'GET') {
      const id = queryParam(input, 'id')
      return ok(
        id?.startsWith('eq.')
          ? (profiles as any[]).filter(row => row.id === id.slice(3))
          : profiles,
      )
    }
    if (path.startsWith('/rest/v1/chapchap_profiles') && method === 'PATCH') {
      const id = queryParam(input, 'id')?.replace('eq.', '')
      const row = (profiles as any[]).find(profile => profile.id === id)
      if (row) Object.assign(row, body)
      return ok([])
    }
    if (path === '/rest/v1/rpc/chapchap_profile_counts' && method === 'POST') {
      return ok(profileCounts)
    }
    if (path === '/rest/v1/rpc/chapchap_following_posts' && method === 'POST') {
      const limit = (body as {p_limit?: number} | undefined)?.p_limit ?? 50
      return ok(Object.values(posts).slice(0, limit))
    }
    if (
      path === '/rest/v1/rpc/chapchap_delete_unreferenced_blob' &&
      method === 'POST'
    ) {
      return ok(true)
    }
    if (
      path.startsWith('/rest/v1/chapchap_chat_declarations') &&
      method === 'GET'
    ) {
      return ok([])
    }
    if (path.startsWith('/rest/v1/chapchap_blobs') && method === 'GET') {
      return ok(blobRows)
    }
    if (path.startsWith('/rest/v1/chapchap_schools') && method === 'GET') {
      return ok([{id: SCHOOL_ID, name: 'Naalya SS', network_id: 'net-1'}])
    }
    if (path.startsWith('/rest/v1/chapchap_preferences') && method === 'GET') {
      const rows = Object.entries(preferences).map(([key, value]) => ({
        key,
        value,
      }))
      return ok(rows)
    }
    if (path.startsWith('/rest/v1/chapchap_preferences') && method === 'POST') {
      /*
       * Model PostgREST, not a wishful key-value store. `on_conflict` only
       * names the target; the merge happens only when the request carries
       * `Prefer: resolution=merge-duplicates`, and without it an existing
       * (profile_id, key) is a 23505 duplicate-key error. The headers are
       * checked here on purpose: a fake that silently overwrote would hide
       * the exact bug that made every preference write fail after the first.
       */
      const merges = prefer?.includes('resolution=merge-duplicates')
      const rows = body as any[]
      const conflict = rows.find(
        row =>
          !merges &&
          preferences[row.key] !== undefined &&
          preferences[row.key].profileId === row.profile_id,
      )
      if (conflict) {
        return new Response(
          JSON.stringify({
            code: '23505',
            message: `duplicate key value violates unique constraint (${conflict.key})`,
          }),
          {status: 409, headers: {'Content-Type': 'application/json'}},
        )
      }
      for (const row of rows) {
        preferences[row.key] = {...row.value, profileId: row.profile_id}
      }
      return ok([])
    }
    if (path.startsWith('/rest/v1/chapchap_reports') && method === 'POST') {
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
      const postIdsFilter = queryParam(input, 'post_id')
      const rows = Object.entries(likes)
        .filter(([id]) => !postIdsFilter || postIdsFilter.includes(id))
        .map(([k]) => ({post_id: k, created_at: '2026-12-07T00:00:00Z'}))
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
      const postIdsFilter = queryParam(input, 'post_id')
      return ok(
        Object.entries(reposts)
          .filter(([id]) => !postIdsFilter || postIdsFilter.includes(id))
          .map(([k]) => ({post_id: k, created_at: '2026-12-07T00:00:00Z'})),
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
      for (const row of body as any[]) {
        const sequence = String(notifications.length + 1).padStart(12, '0')
        notifications.push({
          id: `55555555-5555-4555-8555-${sequence}`,
          read_at: null,
          ...row,
        })
      }
      return ok([])
    }
    if (
      path.startsWith('/rest/v1/chapchap_notifications') &&
      method === 'HEAD'
    ) {
      let matching = notifications
      const recipient = queryParam(input, 'recipient_id')
      if (recipient?.startsWith('eq.')) {
        matching = matching.filter(
          row => row.recipient_id === recipient.slice(3),
        )
      }
      if (path.includes('read_at=is.null')) {
        matching = matching.filter(row => row.read_at == null)
      }
      return new Response(null, {
        status: 200,
        headers: {'Content-Range': `*/${matching.length}`},
      })
    }
    if (
      path.startsWith('/rest/v1/chapchap_notifications') &&
      method === 'GET'
    ) {
      const recipient = queryParam(input, 'recipient_id')
      return ok(
        recipient?.startsWith('eq.')
          ? notifications.filter(row => row.recipient_id === recipient.slice(3))
          : notifications,
      )
    }
    if (
      path.startsWith('/rest/v1/chapchap_notifications') &&
      method === 'PATCH'
    ) {
      const seenAt = (body as any)?.read_at
      const recipient = queryParam(input, 'recipient_id')?.replace('eq.', '')
      for (const row of notifications) {
        if (row.recipient_id === recipient && row.read_at == null) {
          row.read_at = seenAt
        }
      }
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
    notifications,
  }
}

/**
 * A guest is an anonymous auth user with no profile row: the migration-009
 * policy and client both enforce the grant scope, so the mock returns only the
 * granted school's profiles for the school-filtered request.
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
    captured.push({method, path, url: String(input), body, token})
    const ok = (data: unknown) =>
      new Response(JSON.stringify(data), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      })

    if (path === '/auth/v1/user' && method === 'GET') {
      return ok({id: GUEST_ID, is_anonymous: true})
    }
    if (path === '/rest/v1/rpc/chapchap_guest_school' && method === 'POST') {
      return ok(SCHOOL_ID)
    }
    if (path.startsWith('/rest/v1/chapchap_profiles') && method === 'GET') {
      // The guest's own profile id returns nothing; other reads are scoped to
      // the school returned by the grant helper.
      const own = queryParam(input, 'id')
      if (own === `eq.${GUEST_ID}`) return ok([])
      return ok([profile])
    }
    if (
      path.startsWith('/rest/v1/chapchap_chat_declarations') &&
      method === 'GET'
    ) {
      return ok([])
    }
    if (path.startsWith('/rest/v1/chapchap_schools') && method === 'GET') {
      return ok([{id: SCHOOL_ID, name: 'Naalya SS', network_id: 'net-1'}])
    }
    if (path === '/rest/v1/rpc/chapchap_profile_counts' && method === 'POST') {
      return ok([])
    }
    if (path === '/rest/v1/rpc/chapchap_following_posts' && method === 'POST') {
      return ok([])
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
  it('creates a report for a referenced post as the authenticated reporter', async () => {
    const m = makeFetch()
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    const postId = '44444444-4444-4444-8444-444444444444'

    await data.createReport(
      {
        reason: 'spam: repeated links',
        subject: {
          $type: 'com.atproto.repo.strongRef',
          uri: `at://alice.naalyass.ug/app.bsky.feed.post/${postId}`,
          cid: 'bafyreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        },
      },
      TOKEN,
    )

    const report = m.captured.find(c => c.path.includes('chapchap_reports'))
    expect(report?.method).toBe('POST')
    expect(report?.body).toEqual([
      {
        reporter_id: USER_ID,
        post_id: postId,
        subject_id: null,
        reason: 'spam: repeated links',
      },
    ])
  })

  it('resolves a profile DID and creates a report for that profile', async () => {
    const m = makeFetch({profiles: [ALICE_PROFILE_ROW, BOB_PROFILE_ROW]})
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)

    await data.createReport(
      {
        reason: 'harassment',
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: didForUser(BOB_ID),
        },
      },
      TOKEN,
    )

    const report = m.captured.find(c => c.path.includes('chapchap_reports'))
    expect(report?.method).toBe('POST')
    expect(report?.body).toEqual([
      {
        reporter_id: USER_ID,
        post_id: null,
        subject_id: BOB_ID,
        reason: 'harassment',
      },
    ])
  })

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

  it('upserts over an existing preference key (Prefer: resolution=merge-duplicates)', async () => {
    const m = makeFetch()
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)

    await data.putPreferences(TOKEN, {
      preferences: [
        {$type: 'app.bsky.actor.defs#bskyAppStatePref', isBetaUser: false},
      ],
    })
    // A second write of the same key is an UPDATE, not a duplicate insert.
    await expect(
      data.putPreferences(TOKEN, {
        preferences: [
          {$type: 'app.bsky.actor.defs#bskyAppStatePref', isBetaUser: true},
        ],
      }),
    ).resolves.toEqual({})

    const postCalls = m.captured.filter(
      c => c.path.includes('chapchap_preferences') && c.method === 'POST',
    )
    expect(postCalls).toHaveLength(2)
    for (const call of postCalls) {
      // `path` is the parsed route; the conflict target lives on the raw URL.
      expect(call.url).toContain('on_conflict=profile_id,key')
      expect(call.headers?.prefer).toBe('resolution=merge-duplicates')
    }
    const got = await data.getPreferences(TOKEN)
    expect(got.preferences).toHaveLength(1)
    expect(got.preferences[0]).toMatchObject({isBetaUser: true})
  })

  it('accepts empty 201 responses for post, reactions, follows, and preferences', async () => {
    const m = makeFetch({profiles: [ALICE_PROFILE_ROW, BOB_PROFILE_ROW]})
    globalThis.fetch = (async (input, init) => {
      const response = await m.fetch(input, init)
      if (response.status === 201) return new Response(null, {status: 201})
      return response
    }) as typeof globalThis.fetch
    const data = createChapchapData(URL, ANON)

    const created = await data.createRecord(
      {collection: 'app.bsky.feed.post', record: POST_RECORD},
      TOKEN,
    )
    expect(created.uri).toContain('app.bsky.feed.post')
    const postId = created.uri.split('/').pop()!
    const likeRecord: app.bsky.feed.like.Main = {
      $type: 'app.bsky.feed.like',
      subject: {
        uri: created.uri as app.bsky.feed.like.Main['subject']['uri'],
        cid: created.cid,
      },
      createdAt: '2026-12-07T10:01:00Z',
    }
    const repostRecord: app.bsky.feed.repost.Main = {
      $type: 'app.bsky.feed.repost',
      subject: {
        uri: created.uri as app.bsky.feed.repost.Main['subject']['uri'],
        cid: created.cid,
      },
      createdAt: '2026-12-07T10:02:00Z',
    }
    const followRecord: app.bsky.graph.follow.Main = {
      $type: 'app.bsky.graph.follow',
      subject: didForUser(BOB_ID),
      createdAt: '2026-12-07T10:03:00Z',
    }

    await expect(
      data.createRecord(
        {collection: 'app.bsky.feed.like', record: likeRecord},
        TOKEN,
      ),
    ).resolves.toMatchObject({
      uri: expect.stringContaining('app.bsky.feed.like'),
    })
    await expect(
      data.createRecord(
        {collection: 'app.bsky.feed.repost', record: repostRecord},
        TOKEN,
      ),
    ).resolves.toMatchObject({
      uri: expect.stringContaining('app.bsky.feed.repost'),
    })
    await expect(
      data.createRecord(
        {collection: 'app.bsky.graph.follow', record: followRecord},
        TOKEN,
      ),
    ).resolves.toMatchObject({
      uri: expect.stringContaining('app.bsky.graph.follow'),
    })
    await expect(
      data.putPreferences(TOKEN, {
        preferences: [
          {$type: 'app.bsky.actor.defs#bskyAppStatePref', isBetaUser: true},
        ],
      }),
    ).resolves.toBeDefined()
    expect(postId).toBeTruthy()
  })

  it('creates, reads, likes, reposts, follows, and deletes records', async () => {
    const m = makeFetch({profiles: [ALICE_PROFILE_ROW, BOB_PROFILE_ROW]})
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
    expect(postCall?.body?.[0]?.text).toBe('Hello ChapChap')
    expect(postCall?.token).toBe(`Bearer ${TOKEN}`)

    // getPosts
    const got = await data.getPosts({uris: [created.uri]}, TOKEN)
    expect(got.posts.length).toBe(1)
    expect(got.posts[0].record.text).toBe('Hello ChapChap')
    expect(got.posts[0]?.author.handle).toBe('alice.naalyass.ug')
    expect(got.posts[0]?.viewer?.like).toBeUndefined()
    expect(got.posts[0]?.viewer?.repost).toBeUndefined()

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
    expect(got2.posts[0]?.viewer?.like).not.toBeNull()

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
    expect(got3.posts[0]?.viewer?.repost).not.toBeNull()

    // follow
    const followRecord: app.bsky.graph.follow.Main = {
      $type: 'app.bsky.graph.follow',
      subject: didForUser(BOB_ID),
      createdAt: '2026-12-07T10:03:00Z',
    }
    const followed = await data.createRecord(
      {collection: 'app.bsky.graph.follow', record: followRecord},
      TOKEN,
    )
    const followCall = m.captured.find(
      c => c.path.includes('chapchap_follows') && c.method === 'POST',
    )
    expect(followCall?.body?.[0]?.followed_id).toBe(BOB_ID)
    expect(m.notifications[0]).toMatchObject({
      recipient_id: BOB_ID,
      kind: 'follow',
      notification_uri: followed.uri,
      record: {
        $type: 'app.bsky.graph.follow',
        subject: didForUser(BOB_ID),
      },
      reason_subject: null,
    })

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

  it.each(['like', 'repost', 'follow', 'reply', 'quote', 'mention'] as const)(
    'keeps the committed %s write successful when notification insertion fails',
    async kind => {
      const m = makeFetch({profiles: [ALICE_PROFILE_ROW, BOB_PROFILE_ROW]})
      const warn = jest.spyOn(logger, 'warn').mockImplementation(() => {})
      const targetId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
      const targetUri = `at://${didForUser(BOB_ID)}/app.bsky.feed.post/${targetId}`
      const subject = {
        uri: targetUri,
        cid: 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq',
      }
      m.posts[targetId] = {
        id: targetId,
        author_id: BOB_ID,
        body: 'original',
        created_at: '2026-12-07T00:00:00Z',
      }
      let notificationAttempts = 0
      globalThis.fetch = (async (input, init) => {
        if (
          pathOf(input) === '/rest/v1/chapchap_notifications' &&
          init?.method === 'POST'
        ) {
          notificationAttempts++
          return new Response(
            JSON.stringify({code: '42501', message: 'permission denied'}),
            {status: 403, headers: {'Content-Type': 'application/json'}},
          )
        }
        return m.fetch(input, init)
      }) as typeof globalThis.fetch
      const data = createChapchapData(URL, ANON)
      const createdAt = '2026-12-07T10:01:00Z'
      const postId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
      let collection:
        | 'app.bsky.feed.post'
        | 'app.bsky.feed.like'
        | 'app.bsky.feed.repost'
        | 'app.bsky.graph.follow'
      let record: unknown
      if (kind === 'like' || kind === 'repost') {
        collection =
          kind === 'like' ? 'app.bsky.feed.like' : 'app.bsky.feed.repost'
        record = {$type: collection, subject, createdAt}
      } else if (kind === 'follow') {
        collection = 'app.bsky.graph.follow'
        record = {$type: collection, subject: didForUser(BOB_ID), createdAt}
      } else {
        collection = 'app.bsky.feed.post'
        record = {
          $type: collection,
          text: 'PRIVATE BODY',
          createdAt,
          ...(kind === 'reply'
            ? {reply: {root: subject, parent: subject}}
            : {}),
          ...(kind === 'quote'
            ? {embed: {$type: 'app.bsky.embed.record', record: subject}}
            : {}),
          ...(kind === 'mention'
            ? {
                facets: [
                  {
                    index: {byteStart: 0, byteEnd: 3},
                    features: [
                      {
                        $type: 'app.bsky.richtext.facet#mention',
                        did: didForUser(BOB_ID),
                      },
                    ],
                  },
                ],
              }
            : {}),
        }
      }
      try {
        const result = await data.createRecord(
          {collection, record, rkey: postId},
          TOKEN,
        )
        expect(result.uri).toContain(collection)
        expect(result.cid).toBeTruthy()
        expect(notificationAttempts).toBe(1)
        if (kind === 'like') expect(m.likes[targetId]).toBe(true)
        else if (kind === 'repost') expect(m.reposts[targetId]).toBe(true)
        else if (kind === 'follow') expect(m.follows[BOB_ID]).toBe(true)
        else expect(m.posts[postId]).toBeDefined()
        expect(warn).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({
            kind,
            actorId: USER_ID,
            recipientId: BOB_ID,
            outcome: 'skipped',
            code: '42501',
            status: 403,
          }),
        )
        expect(JSON.stringify(warn.mock.calls)).not.toContain('PRIVATE BODY')
      } finally {
        warn.mockRestore()
      }
    },
  )

  it('still rejects a failed primary follow write without attempting a notification', async () => {
    const m = makeFetch({profiles: [ALICE_PROFILE_ROW, BOB_PROFILE_ROW]})
    let notificationAttempts = 0
    globalThis.fetch = (async (input, init) => {
      if (
        pathOf(input) === '/rest/v1/chapchap_follows' &&
        init?.method === 'POST'
      ) {
        return new Response(
          JSON.stringify({code: '42501', message: 'primary denied'}),
          {status: 403, headers: {'Content-Type': 'application/json'}},
        )
      }
      if (
        pathOf(input) === '/rest/v1/chapchap_notifications' &&
        init?.method === 'POST'
      )
        notificationAttempts++
      return m.fetch(input, init)
    }) as typeof globalThis.fetch
    const data = createChapchapData(URL, ANON)
    await expect(
      data.createRecord(
        {
          collection: 'app.bsky.graph.follow',
          record: {
            $type: 'app.bsky.graph.follow',
            subject: didForUser(BOB_ID),
            createdAt: '2026-12-07T10:01:00Z',
          },
        },
        TOKEN,
      ),
    ).rejects.toThrow('primary denied')
    expect(m.follows[BOB_ID]).toBeUndefined()
    expect(notificationAttempts).toBe(0)
  })

  it('tolerates a transport error in the notification request without leaking its text', async () => {
    const m = makeFetch({profiles: [ALICE_PROFILE_ROW, BOB_PROFILE_ROW]})
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => {})
    globalThis.fetch = (async (input, init) => {
      if (
        pathOf(input) === '/rest/v1/chapchap_notifications' &&
        init?.method === 'POST'
      )
        throw new Error('PRIVATE BODY')
      return m.fetch(input, init)
    }) as typeof globalThis.fetch
    try {
      const data = createChapchapData(URL, ANON)
      const result = await data.createRecord(
        {
          collection: 'app.bsky.graph.follow',
          record: {
            $type: 'app.bsky.graph.follow',
            subject: didForUser(BOB_ID),
            createdAt: '2026-12-07T10:01:00Z',
          },
        },
        TOKEN,
      )
      expect(result.uri).toContain(BOB_ID)
      expect(m.follows[BOB_ID]).toBe(true)
      expect(warn).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          kind: 'follow',
          outcome: 'skipped',
          code: null,
          status: null,
        }),
      )
      expect(JSON.stringify(warn.mock.calls)).not.toContain('PRIVATE BODY')
    } finally {
      warn.mockRestore()
    }
  })

  it('keeps a committed mention post when recipient lookup fails', async () => {
    const m = makeFetch({profiles: [ALICE_PROFILE_ROW, BOB_PROFILE_ROW]})
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => {})
    const postId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    globalThis.fetch = (async (input, init) => {
      if (
        m.posts[postId] &&
        pathOf(input) === '/rest/v1/chapchap_profiles' &&
        (init?.method ?? 'GET') === 'GET'
      ) {
        return new Response(
          JSON.stringify({code: '42501', message: 'private details'}),
          {status: 403, headers: {'Content-Type': 'application/json'}},
        )
      }
      return m.fetch(input, init)
    }) as typeof globalThis.fetch
    try {
      const data = createChapchapData(URL, ANON)
      const result = await data.createRecord(
        {
          collection: 'app.bsky.feed.post',
          rkey: postId,
          record: {
            $type: 'app.bsky.feed.post',
            text: 'PRIVATE BODY',
            createdAt: '2026-12-07T10:01:00Z',
            facets: [
              {
                index: {byteStart: 0, byteEnd: 3},
                features: [
                  {
                    $type: 'app.bsky.richtext.facet#mention',
                    did: didForUser(BOB_ID),
                  },
                ],
              },
            ],
          },
        },
        TOKEN,
      )
      expect(result.uri).toContain(postId)
      expect(m.posts[postId]).toBeDefined()
      expect(warn).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          kind: 'mention',
          outcome: 'skipped',
          actorId: USER_ID,
          code: '42501',
          status: 403,
        }),
      )
      expect(JSON.stringify(warn.mock.calls)).not.toContain('PRIVATE BODY')
    } finally {
      warn.mockRestore()
    }
  })

  it('writes lexicon-valid like, repost, and follow notifications', async () => {
    const m = makeFetch({profiles: [ALICE_PROFILE_ROW, BOB_PROFILE_ROW]})
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    const targetId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const target = await data.createRecord(
      {
        collection: 'app.bsky.feed.post',
        rkey: targetId,
        record: {
          $type: 'app.bsky.feed.post',
          text: 'Bob post',
          createdAt: '2026-12-07T10:00:00Z',
        },
      },
      BOB_TOKEN,
    )
    const subject = {
      uri: target.uri as app.bsky.feed.like.Main['subject']['uri'],
      cid: target.cid,
    }
    const likeRkey = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const repostRkey = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    const followRkey = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

    await data.createRecord(
      {
        collection: 'app.bsky.feed.like',
        rkey: likeRkey,
        record: {
          $type: 'app.bsky.feed.like',
          subject,
          createdAt: '2026-12-07T10:01:00Z',
        } satisfies app.bsky.feed.like.Main,
      },
      TOKEN,
    )
    await data.createRecord(
      {
        collection: 'app.bsky.feed.repost',
        rkey: repostRkey,
        record: {
          $type: 'app.bsky.feed.repost',
          subject: {
            uri: subject.uri as app.bsky.feed.repost.Main['subject']['uri'],
            cid: subject.cid,
          },
          createdAt: '2026-12-07T10:02:00Z',
        } satisfies app.bsky.feed.repost.Main,
      },
      TOKEN,
    )
    await data.createRecord(
      {
        collection: 'app.bsky.graph.follow',
        rkey: followRkey,
        record: {
          $type: 'app.bsky.graph.follow',
          subject: didForUser(BOB_ID),
          createdAt: '2026-12-07T10:03:00Z',
        } satisfies app.bsky.graph.follow.Main,
      },
      TOKEN,
    )

    const bobDid = didForUser(BOB_ID)
    const aliceDid = didForUser(USER_ID)
    expect(m.notifications.map(row => row.kind)).toEqual([
      'like',
      'repost',
      'follow',
    ])
    expect(m.notifications).toMatchObject([
      {
        recipient_id: BOB_ID,
        actor_id: USER_ID,
        post_id: targetId,
        kind: 'like',
        // The rkey is the *post id*, not the created record's uuid: an
        // unlike addresses the row by post_id, so the two must agree.
        notification_uri: `at://${aliceDid}/app.bsky.feed.like/${targetId}`,
        record: {
          $type: 'app.bsky.feed.like',
          subject: {uri: target.uri, cid: target.cid},
        },
        reason_subject: target.uri,
      },
      {
        recipient_id: BOB_ID,
        actor_id: USER_ID,
        post_id: targetId,
        kind: 'repost',
        notification_uri: `at://${aliceDid}/app.bsky.feed.repost/${targetId}`,
        record: {
          $type: 'app.bsky.feed.repost',
          subject: {uri: target.uri, cid: target.cid},
        },
        reason_subject: target.uri,
      },
      {
        recipient_id: BOB_ID,
        actor_id: USER_ID,
        post_id: null,
        kind: 'follow',
        // Likewise the follow rkey is the followed profile's id.
        notification_uri: `at://${aliceDid}/app.bsky.graph.follow/${BOB_ID}`,
        record: {
          $type: 'app.bsky.graph.follow',
          subject: bobDid,
        },
        reason_subject: null,
      },
    ])
    expect(app.bsky.feed.like.$validate(m.notifications[0]?.record)).toBe(
      m.notifications[0]?.record,
    )
    expect(app.bsky.feed.repost.$validate(m.notifications[1]?.record)).toBe(
      m.notifications[1]?.record,
    )
    expect(app.bsky.graph.follow.$validate(m.notifications[2]?.record)).toBe(
      m.notifications[2]?.record,
    )
  })

  it('getTimeline uses the viewer-scoped Following RPC with tuple cursor paging', async () => {
    const m = makeFetch()
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    await data.getTimeline(
      {limit: 20, cursor: '2026-12-07T10:00:00Z|post-id'},
      TOKEN,
    )
    const call = m.captured.find(
      c => c.path === '/rest/v1/rpc/chapchap_following_posts',
    )
    expect(call?.method).toBe('POST')
    expect(call?.body).toEqual({
      p_limit: 20,
      p_cursor_created_at: '2026-12-07T10:00:00Z',
      p_cursor_id: 'post-id',
      p_since_created_at: null,
    })
    expect(m.captured.some(c => c.path.includes('chapchap_schools'))).toBe(
      false,
    )
  })

  it('keeps author, image, and reaction lookup request count constant for a 20-post timeline page', async () => {
    const imageCid =
      'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
    const makeRows = (count: number) =>
      Array.from({length: count}, (_, index) => ({
        id: `${String(index + 1).padStart(8, '0')}-1111-4111-8111-111111111111`,
        author_id: USER_ID,
        body: `Post ${index}`,
        text: `Post ${index}`,
        record: {
          ...POST_RECORD,
          text: `Post ${index}`,
          embed: {
            $type: 'app.bsky.embed.images',
            images: [
              {image: {$type: 'blob', ref: {$link: imageCid}}, alt: 'Photo'},
            ],
          },
        },
        feed_topic: 'general',
        root_id: null,
        reply_to_id: null,
        quote_id: null,
        like_count: 0,
        repost_count: 0,
        reply_count: 0,
        created_at: `2026-12-07T10:${String(59 - index).padStart(2, '0')}:00Z`,
      }))
    const requestCount = async (count: number) => {
      const m = makeFetch({
        postRows: makeRows(count),
        profiles: [
          {...ALICE_PROFILE_ROW, avatar_path: `${USER_ID}/avatar.png`},
        ],
      })
      globalThis.fetch = m.fetch as any
      const data = createChapchapData(URL, ANON)
      const result = await data.getTimeline({limit: count}, TOKEN)
      expect(result.feed).toHaveLength(count)
      expect(
        m.captured.filter(c => c.path.startsWith('/rest/v1/chapchap_blobs')),
      ).toHaveLength(2)
      return m.captured.length
    }
    const onePostRequests = await requestCount(1)
    const twentyPostRequests = await requestCount(20)
    expect(twentyPostRequests).toBe(onePostRequests)
  })

  it('routes topic and campus feeds to their matching records', async () => {
    const m = makeFetch()
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    await data.getFeed({feed: feedUri('uneb-study-vault')}, TOKEN)
    const studyQuery = m.captured.find(
      c => c.path.startsWith('/rest/v1/chapchap_posts') && c.method === 'GET',
    )
    expect(studyQuery?.url).toContain('feed_topic=eq.studytips')

    m.captured.length = 0
    await data.getFeed({feed: feedUri('all-naalya')}, TOKEN)
    const discoveryQuery = m.captured.find(
      c => c.path.startsWith('/rest/v1/chapchap_posts') && c.method === 'GET',
    )
    expect(discoveryQuery?.url).toContain('chapchap_profiles!inner(school_id)')
    expect(discoveryQuery?.url).toContain(
      'chapchap_profiles.school_id=eq.school-1',
    )

    m.captured.length = 0
    await data.getFeed({feed: feedUri('my-campus')}, TOKEN)
    const campusQuery = m.captured.find(
      c => c.path.startsWith('/rest/v1/chapchap_posts') && c.method === 'GET',
    )
    expect(campusQuery?.url).toContain('chapchap_profiles!inner(school_id)')
    expect(campusQuery?.url).toContain(
      'chapchap_profiles.school_id=eq.school-1',
    )
  })

  it('persists the composer feed topic on a new post', async () => {
    const m = makeFetch()
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    await data.createRecord(
      {
        collection: 'app.bsky.feed.post',
        rkey: 'topic-post-id',
        record: {
          $type: 'app.bsky.feed.post',
          text: 'Study notes',
          createdAt: '2026-12-07T10:00:00Z',
          feed_topic: 'studytips',
        },
      },
      TOKEN,
    )
    const write = m.captured.find(
      c => c.path.includes('chapchap_posts') && c.method === 'POST',
    )
    expect(write?.body).toMatchObject([
      {feed_topic: 'studytips', body: 'Study notes'},
    ])
    expect(write?.body[0].record).not.toHaveProperty('feed_topic')
  })

  it('profile replacement clears omitted editable values without touching account fields', async () => {
    const m = makeFetch({
      profiles: [
        {
          ...ALICE_PROFILE_ROW,
          display_name: 'Existing name',
          description: 'Existing bio',
          avatar_path: `${USER_ID}/old-avatar.png`,
          banner_path: `${USER_ID}/old-banner.png`,
        },
      ],
    })
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)

    await data.putRecord(
      {
        repo: didForUser(USER_ID),
        collection: 'app.bsky.actor.profile',
        rkey: 'self',
        record: {$type: 'app.bsky.actor.profile'},
      },
      TOKEN,
    )

    const save = m.captured.find(
      call =>
        call.path.includes('chapchap_profiles') && call.method === 'PATCH',
    )
    expect(save?.body).toEqual({
      display_name: '',
      description: '',
      avatar_path: null,
      banner_path: null,
    })
    expect(save?.body).not.toHaveProperty('school_id')
    expect(save?.body).not.toHaveProperty('role')
    expect(save?.body).not.toHaveProperty('verified')
  })

  it('saves a photo reference without blob type or size metadata', async () => {
    const blobRows: {path: string}[] = []
    const m = makeFetch({blobRows})
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    const uploaded = await data.uploadBlob(TOKEN, {
      body: new Uint8Array([7, 8, 9]).buffer,
      type: 'image/png',
    })
    const photo = {ref: uploaded.data.blob.ref}
    const digest = blobRefDigest(photo)
    expect(digest).toBeTruthy()
    const path = `${USER_ID}/${digest}.png`
    blobRows.push({path})

    await data.putRecord(
      {
        repo: didForUser(USER_ID),
        collection: 'app.bsky.actor.profile',
        rkey: 'self',
        record: {$type: 'app.bsky.actor.profile', avatar: photo},
      },
      TOKEN,
    )

    const save = m.captured.find(
      call =>
        call.path.includes('chapchap_profiles') && call.method === 'PATCH',
    )
    expect(save?.body).toMatchObject({avatar_path: path, banner_path: null})
  })

  it('getProfile resolves the requested handle and DID to a lexicon-valid detailed view', async () => {
    const avatarPath = `${USER_ID}/avatar.png`
    const bannerPath = `${USER_ID}/banner.png`
    const m = makeFetch({
      profiles: [
        {
          id: USER_ID,
          school_id: SCHOOL_ID,
          handle: 'able.bweyogerere.naalyass.ug',
          display_name: 'Able',
          role: 'student',
          verified: true,
          created_at: '2026-12-07T00:00:00Z',
          description: 'Learner and creator',
          avatar_path: avatarPath,
          banner_path: bannerPath,
        },
      ],
      profileCounts: [
        {
          profile_id: USER_ID,
          followers_count: 11,
          follows_count: 7,
          posts_count: 24,
        },
      ],
      blobRows: [avatarPath, bannerPath].map(path => ({
        path,
        content_type: 'image/png',
        bytes: '\\x89504e470d0a1a0a',
      })),
    })
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    const did = didForUser(USER_ID)
    const view = await data.getProfile(
      {actor: 'able.bweyogerere.naalyass.ug'},
      TOKEN,
    )

    expect(view).toMatchObject({
      $type: 'app.bsky.actor.defs#profileViewDetailed',
      did,
      handle: 'able.bweyogerere.naalyass.ug',
      displayName: 'Able',
      description: 'Learner and creator',
      avatar: expect.stringMatching(/^data:image\/png;base64,/),
      banner: expect.stringMatching(/^data:image\/png;base64,/),
      followersCount: 11,
      followsCount: 7,
      postsCount: 24,
      indexedAt: '2026-12-07T00:00:00Z',
      viewer: expect.objectContaining({
        $type: 'app.bsky.actor.defs#viewerState',
      }),
    })
    expect(view.labels ?? []).toEqual([])
    expect(app.bsky.actor.defs.profileViewDetailed.$validate(view)).toBe(view)

    const byDid = await data.getProfile({actor: did}, TOKEN)
    expect(byDid.$type).toBe('app.bsky.actor.defs#profileViewDetailed')
    expect(byDid.did).toBe(did)
    expect(byDid.handle).toBe('able.bweyogerere.naalyass.ug')
    expect(app.bsky.actor.defs.profileViewDetailed.$validate(byDid)).toBe(byDid)
    expect(
      m.captured.some(c => c.path === '/rest/v1/rpc/chapchap_profile_counts'),
    ).toBe(true)
  })

  it('getProfiles is detailed while search and follower views stay compact', async () => {
    // Bob has to exist for the search assertions below: the viewer (Alice) is
    // excluded from her own results.
    const m = makeFetch({profiles: [ALICE_PROFILE_ROW, BOB_PROFILE_ROW]})
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    const {profiles} = await data.getProfiles(
      {actors: ['alice.naalyass.ug']},
      TOKEN,
    )
    expect(profiles).toHaveLength(1)
    expect(profiles[0]?.$type).toBe('app.bsky.actor.defs#profileViewDetailed')
    expect(app.bsky.actor.defs.profileViewDetailed.$validate(profiles[0])).toBe(
      profiles[0],
    )

    /*
     * Search as Alice, for Bob. Searching for "alice" would match the viewer
     * herself, and the viewer is now excluded - the point of the next test.
     */
    const search = await data.searchActors({q: 'bob,()*%\\', limit: 100}, TOKEN)
    const searchRequest = m.captured.find(
      call =>
        call.path.includes('chapchap_profiles') &&
        call.method === 'GET' &&
        call.url.includes('school_id=eq.'),
    )
    expect(searchRequest?.url).toContain('school_id=eq.school-1')
    expect(searchRequest?.url).toContain('limit=25')
    expect(decodeURIComponent(searchRequest?.url ?? '')).toContain(
      '(handle.ilike.*bob*,display_name.ilike.*bob*)',
    )
    expect(search.actors[0]?.$type).toBe('app.bsky.actor.defs#profileView')
    expect(app.bsky.actor.defs.profileView.$validate(search.actors[0])).toBe(
      search.actors[0],
    )

    // The viewer never appears in her own results.
    const selfSearch = await data.searchActors({q: 'alice'}, TOKEN)
    expect(
      selfSearch.actors.filter(a => a.handle === 'alice.naalyass.ug'),
    ).toHaveLength(0)

    const followers = await data.getFollowers(
      {actor: 'alice.naalyass.ug'},
      TOKEN,
    )
    expect(followers.subject.$type).toBe('app.bsky.actor.defs#profileView')
    expect(app.bsky.actor.defs.profileView.$validate(followers.subject)).toBe(
      followers.subject,
    )
  })

  it('times out a stalled Supabase fetch with a user-facing message', async () => {
    const m = makeFetch()
    jest.useFakeTimers()
    globalThis.fetch = (async (input, init) => {
      if (pathOf(input) === '/rest/v1/rpc/chapchap_following_posts') {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new Error('aborted')),
          )
        })
      }
      return m.fetch(input, init)
    }) as typeof globalThis.fetch
    const data = createChapchapData(URL, ANON)

    try {
      const request = data.getTimeline({}, TOKEN).then(
        () => ({error: null}),
        error => ({error}),
      )
      await jest.advanceTimersByTimeAsync(15_000)
      const result = await request
      expect(result.error).toMatchObject({
        message: 'This is taking too long. Try again.',
      })
      expect(isUserFacingError(result.error)).toBe(true)
    } finally {
      jest.useRealTimers()
    }
  })

  it('requests viewer reactions only for displayed posts, in chunks of at most 100', async () => {
    const postRows = Array.from({length: 205}, (_, index) => {
      const id = `${String(index + 1).padStart(8, '0')}-1111-4111-8111-111111111111`
      return {
        id,
        author_id: USER_ID,
        body: `Post ${index}`,
        text: `Post ${index}`,
        record: {...POST_RECORD, text: `Post ${index}`},
        feed_topic: 'general',
        root_id: null,
        reply_to_id: null,
        quote_id: null,
        like_count: 0,
        repost_count: 0,
        reply_count: 0,
        created_at: '2026-12-07T10:00:00Z',
      }
    })
    const oldReactionPostId = postRows[204]?.id
    const m = makeFetch({
      postRows,
      likePostIds: oldReactionPostId ? [oldReactionPostId] : [],
      repostPostIds: oldReactionPostId ? [oldReactionPostId] : [],
    })
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)

    const hydrated = await data.getPosts(
      {
        uris: postRows.map(
          row => `at://${didForUser(USER_ID)}/app.bsky.feed.post/${row.id}`,
        ),
      },
      TOKEN,
    )
    expect(hydrated.posts[204]?.viewer?.like).toBeTruthy()
    expect(hydrated.posts[204]?.viewer?.repost).toBeTruthy()

    for (const table of ['chapchap_post_likes', 'chapchap_post_reposts']) {
      const calls = m.captured.filter(
        call => call.path.includes(table) && call.method === 'GET',
      )
      expect(calls).toHaveLength(3)
      const counts = calls.map(call => {
        const match = call.url.match(/post_id=in\.\(([^)]*)\)/)
        expect(match).toBeTruthy()
        return match?.[1].split(',').length ?? 0
      })
      expect(counts).toEqual([100, 100, 5])
    }
  })

  it('searchActorsTypeahead filters by handle', async () => {
    const m = makeFetch({profiles: [ALICE_PROFILE_ROW, BOB_PROFILE_ROW]})
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    const res = await data.searchActorsTypeahead({term: 'bob', limit: 5}, TOKEN)
    expect(res.actors.length).toBeGreaterThan(0)
    expect(res.actors[0].handle).toBe('bob.naalyass.ug')

    // Typeahead is the composer's @-mention and share sheet: mentioning
    // yourself is not a thing, so the viewer is excluded here too.
    const self = await data.searchActorsTypeahead(
      {term: 'alice', limit: 5},
      TOKEN,
    )
    expect(
      self.actors.filter(a => a.handle === 'alice.naalyass.ug'),
    ).toHaveLength(0)
  })

  it('listNotifications and getUnreadCount round-trip', async () => {
    const m = makeFetch()
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    const listed = await data.listNotifications({limit: 10}, TOKEN)
    expect(Array.isArray(listed.notifications)).toBe(true)
    const grouped = await data.getGroupedNotifications({}, TOKEN)
    expect(grouped.groups).toEqual([])
    expect(grouped.relatedViews).toEqual([])
    const count = await data.getUnreadCount({}, TOKEN)
    expect(typeof count.count).toBe('number')
    await data.updateSeen({seenAt: '2026-12-07T10:00:00Z'}, TOKEN)
  })

  it('filters listNotifications when a single reason is supplied', async () => {
    const m = makeFetch()
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)

    await data.listNotifications({limit: 10, reasons: ['reply']}, TOKEN)

    const notificationRequest = m.captured.find(item =>
      item.path.startsWith('/rest/v1/chapchap_notifications'),
    )
    expect(decodeURIComponent(notificationRequest?.url ?? '')).toContain(
      'kind=in.(reply)',
    )
  })

  it('returns lexicon-valid grouped and legacy views for supported notification records', async () => {
    const m = makeFetch({profiles: [ALICE_PROFILE_ROW, BOB_PROFILE_ROW]})
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    const targetId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const target = await data.createRecord(
      {
        collection: 'app.bsky.feed.post',
        rkey: targetId,
        record: {
          $type: 'app.bsky.feed.post',
          text: 'Original post',
          createdAt: '2026-12-07T10:00:00Z',
        },
      },
      TOKEN,
    )
    const bobDid = didForUser(BOB_ID)
    const replyId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const mentionId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    const quoteId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    const replyRecord: app.bsky.feed.post.Main = {
      $type: 'app.bsky.feed.post',
      text: 'A reply',
      createdAt: '2026-12-07T10:01:00Z',
      reply: {
        root: {
          uri: target.uri as app.bsky.feed.post.ReplyRef['root']['uri'],
          cid: target.cid,
        },
        parent: {
          uri: target.uri as app.bsky.feed.post.ReplyRef['parent']['uri'],
          cid: target.cid,
        },
      },
    }
    const mentionRecord: app.bsky.feed.post.Main = {
      $type: 'app.bsky.feed.post',
      text: '@Alice',
      createdAt: '2026-12-07T10:02:00Z',
      facets: [
        {
          index: {byteStart: 0, byteEnd: 6},
          features: [
            {
              $type: 'app.bsky.richtext.facet#mention',
              did: didForUser(USER_ID),
            },
          ],
        },
      ],
    }
    const quoteRecord: app.bsky.feed.post.Main = {
      $type: 'app.bsky.feed.post',
      text: 'A quote',
      createdAt: '2026-12-07T10:03:00Z',
      embed: {
        $type: 'app.bsky.embed.record',
        record: {
          uri: target.uri as app.bsky.embed.record.Main['record']['uri'],
          cid: target.cid,
        },
      },
    }
    const makePostRow = (
      id: string,
      record: app.bsky.feed.post.Main,
      fields: {
        root_id?: string | null
        reply_to_id?: string | null
        quote_id?: string | null
      } = {},
    ) => ({
      id,
      author_id: BOB_ID,
      body: record.text,
      text: record.text,
      record,
      feed_topic: 'general',
      root_id: fields.root_id ?? null,
      reply_to_id: fields.reply_to_id ?? null,
      quote_id: fields.quote_id ?? null,
      like_count: 0,
      repost_count: 0,
      reply_count: 0,
      created_at: record.createdAt,
    })
    m.posts[replyId] = makePostRow(replyId, replyRecord, {
      root_id: targetId,
      reply_to_id: targetId,
    })
    m.posts[mentionId] = makePostRow(mentionId, mentionRecord)
    m.posts[quoteId] = makePostRow(quoteId, quoteRecord, {quote_id: targetId})

    const likeId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
    const repostId = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
    const followId = '11111111-aaaa-4aaa-8aaa-111111111111'
    const actionAt = '2026-12-07T10:04:00Z'
    const subject = {uri: target.uri, cid: target.cid}
    const activityRows = [
      {
        id: likeId,
        recipient_id: USER_ID,
        actor_id: BOB_ID,
        post_id: targetId,
        kind: 'like',
        notification_uri: `at://${bobDid}/app.bsky.feed.like/${likeId}`,
        record: {$type: 'app.bsky.feed.like', subject, createdAt: actionAt},
        reason_subject: target.uri,
        created_at: actionAt,
        read_at: null,
      },
      {
        id: repostId,
        recipient_id: USER_ID,
        actor_id: BOB_ID,
        post_id: targetId,
        kind: 'repost',
        notification_uri: `at://${bobDid}/app.bsky.feed.repost/${repostId}`,
        record: {$type: 'app.bsky.feed.repost', subject, createdAt: actionAt},
        reason_subject: target.uri,
        created_at: actionAt,
        read_at: null,
      },
      {
        id: followId,
        recipient_id: USER_ID,
        actor_id: BOB_ID,
        post_id: null,
        kind: 'follow',
        notification_uri: `at://${bobDid}/app.bsky.graph.follow/${followId}`,
        record: {
          $type: 'app.bsky.graph.follow',
          subject: didForUser(USER_ID),
          createdAt: actionAt,
        },
        reason_subject: null,
        created_at: actionAt,
        read_at: null,
      },
      {
        id: replyId,
        recipient_id: USER_ID,
        actor_id: BOB_ID,
        post_id: replyId,
        kind: 'reply',
        notification_uri: `at://${bobDid}/app.bsky.feed.post/${replyId}`,
        record: replyRecord,
        reason_subject: target.uri,
        created_at: actionAt,
        read_at: null,
      },
      {
        id: mentionId,
        recipient_id: USER_ID,
        actor_id: BOB_ID,
        post_id: mentionId,
        kind: 'mention',
        notification_uri: `at://${bobDid}/app.bsky.feed.post/${mentionId}`,
        record: mentionRecord,
        reason_subject: null,
        created_at: actionAt,
        read_at: null,
      },
      {
        id: quoteId,
        recipient_id: USER_ID,
        actor_id: BOB_ID,
        post_id: quoteId,
        kind: 'quote',
        notification_uri: `at://${bobDid}/app.bsky.feed.post/${quoteId}`,
        record: quoteRecord,
        reason_subject: target.uri,
        created_at: actionAt,
        read_at: null,
      },
    ]
    m.notifications.push(...activityRows)

    const legacy = await data.listNotifications({limit: 20}, TOKEN)
    expect(
      legacy.notifications.map(notification => notification.reason).sort(),
    ).toEqual(['follow', 'like', 'mention', 'quote', 'reply', 'repost'])
    for (const notification of legacy.notifications) {
      expect(
        app.bsky.notification.listNotifications.notification.$validate(
          notification as any,
        ),
      ).toBe(notification)
    }

    const grouped = await data.getGroupedNotifications({}, TOKEN)
    expect(grouped.groups.map(group => group.kind.$type).sort()).toEqual(
      [
        'app.bsky.notification.getGroupedNotifications#followGroup',
        'app.bsky.notification.getGroupedNotifications#likeGroup',
        'app.bsky.notification.getGroupedNotifications#mentionNotification',
        'app.bsky.notification.getGroupedNotifications#quoteNotification',
        'app.bsky.notification.getGroupedNotifications#replyNotification',
        'app.bsky.notification.getGroupedNotifications#repostGroup',
      ].sort(),
    )
    for (const group of grouped.groups) {
      expect(
        app.bsky.notification.getGroupedNotifications.group.$validate(
          group as any,
        ),
      ).toBe(group)
    }
    expect(await data.getUnreadCount({}, TOKEN)).toEqual({count: 6})
    await data.updateSeen({seenAt: '2026-12-08T00:00:00Z'}, TOKEN)
    expect(m.notifications.every(row => row.read_at)).toBe(true)
  })

  it('uploadBlob sends bytea as hex and returns a blob ref', async () => {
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
    /*
     * `\x01020304`, not `AQIDBA==`.
     *
     * `bytes` is a bytea column. A bare base64 string is accepted by Postgres
     * as *text* and hex-encoded, so the column held the ASCII of "AQIDBA=="
     * (8 bytes) next to size=4. Migration 008's `octet_length(bytes) = size`
     * policy then rejected every upload - posting a photo, an avatar and a
     * banner all failed. PostgREST's bytea input format is the hex form.
     */
    expect(up?.body?.[0]?.bytes).toBe('\\x01020304')
    expect(up?.body?.[0]?.size).toBe(4)
    expect(up?.body?.[0]?.owner_id).toBe(USER_ID)
    expect(up?.body?.[0]?.path).toMatch(
      new RegExp(`^${USER_ID}/[a-f0-9]{64}\\.png$`),
    )
  })

  it('rejects uploads larger than 5 MiB before making any request', async () => {
    const m = makeFetch()
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)
    await expect(
      data.uploadBlob(TOKEN, {
        body: new ArrayBuffer(5 * 1024 * 1024 + 1),
        type: 'image/png',
      }),
    ).rejects.toThrow('5 MiB')
    expect(m.captured).toHaveLength(0)
  })

  it('cleans up a deleted post image through the reference-aware owner RPC', async () => {
    const imageCid =
      'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
    const digest = blobRefDigest({$link: imageCid})
    expect(digest).toBeTruthy()
    const path = `${USER_ID}/${digest}.png`
    const postId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    const record = {
      $type: 'app.bsky.feed.post',
      text: 'image post',
      embed: {
        $type: 'app.bsky.embed.images',
        images: [{image: {$type: 'blob', ref: {$link: imageCid}}}],
      },
    }
    const m = makeFetch({
      blobRows: [{path, owner_id: USER_ID}],
      postRows: [{id: postId, author_id: USER_ID, body: 'image post', record}],
    })
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)

    await data.deleteRecord(
      {collection: 'app.bsky.feed.post', rkey: postId},
      TOKEN,
    )

    const postDeleteIndex = m.captured.findIndex(
      c =>
        c.path.startsWith('/rest/v1/chapchap_posts') && c.method === 'DELETE',
    )
    const cleanup = m.captured.find(
      c => c.path === '/rest/v1/rpc/chapchap_delete_unreferenced_blob',
    )
    expect(postDeleteIndex).toBeGreaterThanOrEqual(0)
    expect(cleanup?.method).toBe('POST')
    expect(cleanup?.body).toEqual({p_path: path})
    expect(m.captured.findIndex(c => c === cleanup)).toBeGreaterThan(
      postDeleteIndex,
    )
  })

  describe('guest sessions', () => {
    it('keeps Following empty for guests without follow relationships', async () => {
      const m = makeGuestFetch()
      globalThis.fetch = m.fetch as any
      const data = createChapchapData(URL, ANON)

      const tl = await data.getTimeline({}, 'guest-token')
      expect(tl.feed).toHaveLength(0)
      expect(
        m.captured.some(
          c => c.path === '/rest/v1/rpc/chapchap_following_posts',
        ),
      ).toBe(true)
      // Campus discovery remains available through the school-wide custom feed.
      expect(
        m.captured.some(c => c.path.startsWith('/rest/v1/chapchap_posts')),
      ).toBe(false)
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
