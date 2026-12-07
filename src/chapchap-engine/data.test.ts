jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')

import {type app} from '#/lexicons'

import {createChapchapData} from './data'
import {didForUser} from './auth'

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
      const key = Object.keys(headers).find(k => k.toLowerCase() === 'authorization')
      if (key) token = (headers as Record<string,string>)[key]
    }
    let body: unknown
    if (init?.body) body = JSON.parse(String(init.body))
    captured.push({method, path, body, token})

    const ok = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {status, headers: {'Content-Type': 'application/json'}})

    if (path === '/auth/v1/user' && method === 'GET') return ok({id: USER_ID, email: 'alice@example.test'})
    if (path.startsWith('/rest/v1/chapchap_profiles') && method === 'GET') {
      return ok([{id: USER_ID, school_id: SCHOOL_ID, handle: 'alice.naalyass.ug', display_name: 'Alice', role: 'student', verified: false, created_at: '2026-12-07T00:00:00Z'}])
    }
    if (path.startsWith('/rest/v1/chapchap_schools') && method === 'GET') {
      return ok([{id: SCHOOL_ID, network_id: 'net-1'}])
    }
    if (path.startsWith('/rest/v1/chapchap_preferences') && method === 'GET') {
      const rows = Object.entries(preferences).map(([key, value]) => ({key, value}))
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
      delete posts[id]
      return ok([{id}])
    }
    if (path.startsWith('/rest/v1/chapchap_post_likes') && method === 'GET') {
      const rows = Object.entries(likes).map(([k, v]) => ({post_id: k, created_at: '2026-12-07T00:00:00Z'}))
      return ok(rows)
    }
    if (path.startsWith('/rest/v1/chapchap_post_likes') && method === 'POST') {
      for (const row of body as any[]) likes[row.post_id] = true
      return ok([])
    }
    if (path.startsWith('/rest/v1/chapchap_post_likes') && method === 'DELETE') {
      const postId = queryParam(input, 'post_id')?.replace('eq.', '')
      delete likes[postId ?? '']
      return ok([])
    }
    if (path.startsWith('/rest/v1/chapchap_post_reposts') && method === 'GET') {
      return ok(Object.entries(reposts).map(([k, v]) => ({post_id: k, created_at: '2026-12-07T00:00:00Z'})))
    }
    if (path.startsWith('/rest/v1/chapchap_post_reposts') && method === 'POST') {
      for (const row of body as any[]) reposts[row.post_id] = true
      return ok([])
    }
    if (path.startsWith('/rest/v1/chapchap_post_reposts') && method === 'DELETE') {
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
    if (path.startsWith('/rest/v1/chapchap_notifications') && method === 'POST') {
      return ok([])
    }
    if (path.startsWith('/rest/v1/chapchap_notifications') && method === 'GET') {
      return ok([])
    }
    if (path.startsWith('/rest/v1/chapchap_notifications') && method === 'PATCH') {
      return ok([])
    }
    if (path.startsWith('/rest/v1/chapchap_blobs') && method === 'POST') {
      for (const row of body as any[]) blobs[row.path] = row
      return ok([])
    }
    return new Response('not found', {status: 404})
  }
  return {fetch, captured, posts, likes, reposts, follows, blobs, preferences: () => preferences}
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
    const postCall = m.captured.find(c => c.path.includes('chapchap_preferences') && c.method === 'POST')
    expect(postCall).toBeTruthy()
    const got = await data.getPreferences(TOKEN)
    expect(got.preferences.length).toBe(1)
  })

  it('creates, reads, likes, reposts, follows, and deletes records', async () => {
    const m = makeFetch()
    globalThis.fetch = m.fetch as any
    const data = createChapchapData(URL, ANON)

    const created = await data.createRecord({collection: 'app.bsky.feed.post', record: POST_RECORD}, TOKEN)
    expect(created.uri).toMatch(new RegExp(`^at://${didForUser(USER_ID)}/app.bsky.feed.post/`))
    expect(created.cid).toBeTruthy()
    const postId = created.uri.split('/').pop()!
    const postCall = m.captured.find(c => c.path.includes('chapchap_posts') && c.method === 'POST')
    expect(postCall!.body[0].text).toBe('Hello ChapChap')
    expect(postCall!.token).toBe(`Bearer ${TOKEN}`)

    // getPosts
    const got = await data.getPosts({uris: [created.uri]}, TOKEN)
    expect(got.posts.length).toBe(1)
    expect(got.posts[0].record.text).toBe('Hello ChapChap')
    expect(got.posts[0].author.handle).toBe('alice.naalyass.ug')
    expect(got.posts[0].viewer.like).toBeNull()
    expect(got.posts[0].viewer.repost).toBeNull()

    // like
    const likeRecord: app.bsky.feed.like.Main = {
      $type: 'app.bsky.feed.like',
      subject: {__atproto_ref__: {cid: created.uri.split('/').pop()!}},
      createdAt: '2026-12-07T10:01:00Z',
    }
    await data.createRecord({collection: 'app.bsky.feed.like', record: likeRecord}, TOKEN)
    const likeCall = m.captured.find(c => c.path.includes('chapchap_post_likes') && c.method === 'POST')
    expect(likeCall).toBeTruthy()

    const got2 = await data.getPosts({uris: [created.uri]}, TOKEN)
    expect(got2.posts[0].viewer.like).not.toBeNull()

    // unlike
    await data.deleteRecord({collection: 'app.bsky.feed.like', rkey: created.uri.split('/').pop()!}, TOKEN)
    const delCall = m.captured.find(c => c.path.includes('chapchap_post_likes') && c.method === 'DELETE')
    expect(delCall).toBeTruthy()

    // repost
    const repostRecord: app.bsky.feed.repost.Main = {
      $type: 'app.bsky.feed.repost',
      subject: {__atproto_ref__: {cid: created.uri.split('/').pop()!}},
      createdAt: '2026-12-07T10:02:00Z',
    }
    await data.createRecord({collection: 'app.bsky.feed.repost', record: repostRecord}, TOKEN)
    const got3 = await data.getPosts({uris: [created.uri]}, TOKEN)
    expect(got3.posts[0].viewer.repost).not.toBeNull()

    // follow
    const followRecord: app.bsky.graph.follow.Main = {
      $type: 'app.bsky.graph.follow',
      subject: 'did:plc:bob',
      createdAt: '2026-12-07T10:03:00Z',
    }
    await data.createRecord({collection: 'app.bsky.graph.follow', record: followRecord}, TOKEN)
    const followCall = m.captured.find(c => c.path.includes('chapchap_follows') && c.method === 'POST')
    expect(followCall!.body[0].followed_id).toBe('did:plc:bob')

    // delete own post
    await data.deleteRecord({collection: 'app.bsky.feed.post', rkey: created.uri.split('/').pop()!}, TOKEN)
    const postDel = m.captured.find(c => c.path.includes('chapchap_posts') && c.method === 'DELETE')
    expect(postDel).toBeTruthy()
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
    const res = await data.searchActorsTypeahead({term: 'alice', limit: 5}, TOKEN)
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
    const blob = await data.uploadBlob(TOKEN, {body: bytes as unknown as ArrayBuffer, type: 'image/png'})
    expect(blob.data.$type).toBe('blob')
    expect(blob.data.mimeType).toBe('image/png')
    expect(blob.data.size).toBe(4)
    const up = m.captured.find(c => c.path.includes('chapchap_blobs') && c.method === 'POST')
    expect(up!.body[0].bytes).toBe('AQIDBA==')
    expect(up!.body[0].size).toBe(4)
    expect(up!.body[0].owner_id).toBe(USER_ID)
    expect(up!.body[0].path).toMatch(new RegExp(`^${USER_ID}/[a-f0-9]{64}\\.png$`))
  })
})
