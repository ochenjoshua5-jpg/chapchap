jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')

import {didForUser} from './auth'
import {ChapChapSession} from './ChapChapSession'

/**
 * The profile screen, end to end through the real `fetchHandler`.
 *
 * Every tab on the profile is driven by the account's DID
 * (`author|${profile.did}|${filter}`), not its handle, and the tabs are only as
 * good as how `getAuthorFeed` treats that and each lexicon `filter`. These tests
 * pin the behaviour that made Posts and Media empty and Likes a 501.
 */

const ME = '11111111-1111-4111-8111-111111111111'
const PEER = '22222222-2222-4222-8222-222222222222'
const SCHOOL = '33333333-3333-4333-8333-333333333333'
const NETWORK = 'net-1'
const MY_DID = didForUser(ME)

type Call = {path: string; query: string; method: string}

function row(overrides: Record<string, any> = {}) {
  return {
    school_id: SCHOOL,
    display_name: 'Someone',
    role: 'student',
    verified: false,
    avatar_path: null,
    description: '',
    created_at: '2026-12-01T00:00:00Z',
    ...overrides,
  }
}

const ME_ROW = row({id: ME, handle: 'me.naalya.ug', display_name: 'Me'})
const PEER_ROW = row({
  id: PEER,
  handle: 'grace.naalya.ug',
  display_name: 'Grace',
})

function post(overrides: Record<string, any>) {
  return {
    id: 'post',
    author_id: ME,
    body: '',
    text: 'post',
    feed_topic: 'general',
    root_id: null,
    reply_to_id: null,
    quote_id: null,
    created_at: '2026-12-10T00:00:00Z',
    ...overrides,
  }
}

const IMAGE_RECORD = {
  $type: 'app.bsky.feed.post',
  text: 'a photo',
  createdAt: '2026-12-10T00:00:00Z',
  embed: {
    $type: 'app.bsky.embed.images',
    images: [
      {
        image: {
          $type: 'blob',
          ref: {
            // A real CID: `postView` re-encodes the record to compute its cid,
            // and a made-up link fails `CID.parse` with "Invalid blob reference".
            $link:
              'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq',
          },
          mimeType: 'image/png',
          size: 8,
        },
        alt: '',
      },
    ],
  },
}

function makeFake(opts: {
  profiles: Record<string, any>[]
  posts: any[]
  likes?: any[]
}) {
  const calls: Call[] = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const raw = typeof input === 'string' ? input : String(input)
    const [before = '', query = ''] = raw
      .replace(/^https?:\/\/[^/]+/, '')
      .split('?')
    const path = before
    const params = new URLSearchParams(query)
    calls.push({path, query, method: (init?.method ?? 'GET').toUpperCase()})
    const ok = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: {'Content-Type': 'application/json'},
      })

    if (path === '/auth/v1/user') return ok({id: ME, email: 'me@x.test'})
    if (path === '/rest/v1/chapchap_profiles') {
      const idRaw = params.get('id') ?? ''
      const idEq = idRaw.startsWith('eq.') ? idRaw.slice(3) : undefined
      const idIn = idRaw.startsWith('in.(')
        ? idRaw
            .replace(/^in\.\(/, '')
            .replace(/\)$/, '')
            .split(',')
        : undefined
      const handleEq = params.get('handle')?.replace(/^eq\./, '')
      const schoolIn = params.get('school_id')
      let rows = opts.profiles
      if (idEq) rows = rows.filter(r => r.id === idEq)
      if (idIn) rows = rows.filter(r => idIn.includes(r.id))
      if (handleEq) rows = rows.filter(r => r.handle === handleEq)
      if (schoolIn) {
        const ids = schoolIn
          .replace(/^in\.\(/, '')
          .replace(/\)$/, '')
          .split(',')
        rows = rows.filter(r => ids.includes(r.school_id))
      }
      return ok(rows)
    }
    if (path === '/rest/v1/chapchap_schools')
      return ok([{id: SCHOOL, name: 'Naalya SS', network_id: NETWORK}])
    if (path === '/rest/v1/rpc/chapchap_profile_counts') return ok([])
    if (path === '/rest/v1/chapchap_posts') {
      let rows = [...opts.posts]
      const authorEq = params.get('author_id')?.replace(/^eq\./, '')
      if (authorEq) rows = rows.filter(r => r.author_id === authorEq)
      // Honour the reply filters the engine pushes down.
      const replyToNull = params.get('reply_to_id') === 'is.null'
      const replyToNotNull = params.get('reply_to_id') === 'not.is.null'
      if (replyToNull) rows = rows.filter(r => r.reply_to_id == null)
      if (replyToNotNull) rows = rows.filter(r => r.reply_to_id != null)
      if (params.get('root_id') === 'is.null')
        rows = rows.filter(r => r.root_id == null)
      const idIn = params.get('id')
      if (idIn?.startsWith('in.(')) {
        const ids = idIn
          .replace(/^in\.\(/, '')
          .replace(/\)$/, '')
          .split(',')
        rows = rows.filter(r => ids.includes(r.id))
      }
      const lt = params.get('created_at')?.replace(/^lt\./, '')
      if (lt) rows = rows.filter(r => r.created_at < lt)
      const limit = Number(params.get('limit') ?? 50)
      return ok(
        rows
          .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
          .slice(0, limit),
      )
    }
    if (path === '/rest/v1/chapchap_post_likes') {
      let rows = [...(opts.likes ?? [])]
      const actorEq = params.get('actor_id')?.replace(/^eq\./, '')
      if (actorEq) rows = rows.filter(r => r.actor_id === actorEq)
      const lt = params.get('created_at')?.replace(/^lt\./, '')
      if (lt) rows = rows.filter(r => r.created_at < lt)
      const limit = Number(params.get('limit') ?? 50)
      return ok(rows.slice(0, limit))
    }
    if (path.startsWith('/rest/v1/chapchap_blobs')) return ok([])
    if (path.startsWith('/rest/v1/chapchap_notifications')) return ok([])
    if (path.startsWith('/rest/v1/chapchap_preferences')) return ok([])
    if (path.startsWith('/rest/v1/chapchap_follows')) return ok([])
    if (path.startsWith('/rest/v1/chapchap_post_reposts')) return ok([])
    return ok([])
  }
  ;(fetch as any).__calls = calls
  return {fetch, calls}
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

async function authorFeed(
  session: ChapChapSession,
  filter: string,
  actor: string = MY_DID,
  extra = '',
) {
  const res = await session.fetchHandler(
    `/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(actor)}&filter=${filter}${extra}`,
    {method: 'GET'},
  )
  return {status: res.status, body: await res.json()}
}

describe('profile tabs', () => {
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  const POSTS = [
    post({
      id: 'p-image',
      created_at: '2026-12-10T04:00:00Z',
      record: IMAGE_RECORD,
    }),
    post({
      id: 'p-text',
      created_at: '2026-12-10T03:00:00Z',
      record: {
        $type: 'app.bsky.feed.post',
        text: 'hi',
        createdAt: '2026-12-10T03:00:00Z',
      },
    }),
    post({
      id: 'p-reply-own',
      created_at: '2026-12-10T02:00:00Z',
      reply_to_id: 'p-image',
      root_id: 'p-image',
      record: {
        $type: 'app.bsky.feed.post',
        text: 'r',
        createdAt: '2026-12-10T02:00:00Z',
      },
    }),
    post({
      id: 'p-reply-peer',
      created_at: '2026-12-10T01:00:00Z',
      reply_to_id: 'peer-post',
      root_id: 'peer-post',
      record: {
        $type: 'app.bsky.feed.post',
        text: 'r',
        createdAt: '2026-12-10T01:00:00Z',
      },
    }),
  ]

  it('resolves a DID actor, which is what every profile tab passes', async () => {
    const {fetch} = makeFake({
      profiles: [ME_ROW, PEER_ROW],
      posts: POSTS,
    })
    const session = makeSession(fetch)

    const byDid = await authorFeed(session, 'posts_with_replies', MY_DID)
    const byHandle = await authorFeed(
      session,
      'posts_with_replies',
      'me.naalya.ug',
    )

    expect(byDid.status).toBe(200)
    expect(byHandle.status).toBe(200)
    // Both identifiers must reach the same feed; before the fix the DID hit
    // `handle=eq.<did>`, matched nothing and threw `Actor not found`.
    expect(byDid.body.feed.length).toBe(POSTS.length)
    expect(byDid.body.feed.map((f: any) => f.post.uri)).toEqual(
      byHandle.body.feed.map((f: any) => f.post.uri),
    )
  })

  it('posts_with_media returns only posts with an image embed', async () => {
    const {fetch} = makeFake({profiles: [ME_ROW], posts: POSTS})
    const session = makeSession(fetch)

    const {status, body} = await authorFeed(session, 'posts_with_media')
    expect(status).toBe(200)
    expect(body.feed).toHaveLength(1)
    expect(body.feed[0].post.uri).toContain('p-image')
  })

  it('posts_with_media is empty, not broken, when there is no media', async () => {
    const noMedia = POSTS.filter(p => p.id !== 'p-image')
    const {fetch} = makeFake({profiles: [ME_ROW], posts: noMedia})
    const session = makeSession(fetch)

    const {status, body} = await authorFeed(session, 'posts_with_media')
    expect(status).toBe(200)
    expect(body.feed).toEqual([])
    // No cursor: an exhausted read must stop paging, or the tab spins forever.
    expect(body.cursor).toBeUndefined()
  })

  it('posts_no_replies returns only top-level posts', async () => {
    const {fetch} = makeFake({profiles: [ME_ROW], posts: POSTS})
    const session = makeSession(fetch)

    const {body} = await authorFeed(session, 'posts_no_replies')
    const ids = body.feed.map((f: any) => f.post.uri.split('/').pop())
    expect(ids).toEqual(['p-image', 'p-text'])
  })

  it('posts_and_replies_only returns only replies', async () => {
    const {fetch} = makeFake({profiles: [ME_ROW], posts: POSTS})
    const session = makeSession(fetch)

    const {body} = await authorFeed(session, 'posts_and_replies_only')
    const ids = body.feed.map((f: any) => f.post.uri.split('/').pop())
    expect(ids).toEqual(['p-reply-own', 'p-reply-peer'])
  })

  it('posts_and_author_threads keeps own threads and drops replies into other threads', async () => {
    const {fetch} = makeFake({profiles: [ME_ROW], posts: POSTS})
    const session = makeSession(fetch)

    const {body} = await authorFeed(session, 'posts_and_author_threads')
    const ids = body.feed.map((f: any) => f.post.uri.split('/').pop())
    // Top-level posts, plus the reply whose root is the author's own post.
    expect(ids).toContain('p-image')
    expect(ids).toContain('p-text')
    expect(ids).toContain('p-reply-own')
    expect(ids).not.toContain('p-reply-peer')
  })

  it('posts_with_video is empty rather than every post', async () => {
    const {fetch} = makeFake({profiles: [ME_ROW], posts: POSTS})
    const session = makeSession(fetch)

    const {status, body} = await authorFeed(session, 'posts_with_video')
    expect(status).toBe(200)
    expect(body.feed).toEqual([])
  })

  it('pages with a cursor and does not repeat rows', async () => {
    const many = Array.from({length: 12}, (_, i) =>
      post({
        id: `p-${i}`,
        created_at: `2026-12-10T${String(23 - i).padStart(2, '0')}:00:00Z`,
        record: {
          $type: 'app.bsky.feed.post',
          text: `${i}`,
          createdAt: '2026-12-10T00:00:00Z',
        },
      }),
    )
    const {fetch} = makeFake({profiles: [ME_ROW], posts: many})
    const session = makeSession(fetch)

    const first = await authorFeed(
      session,
      'posts_with_replies',
      MY_DID,
      '&limit=5',
    )
    expect(first.body.feed).toHaveLength(5)
    expect(first.body.cursor).toBeTruthy()

    const second = await authorFeed(
      session,
      'posts_with_replies',
      MY_DID,
      `&limit=5&cursor=${encodeURIComponent(first.body.cursor)}`,
    )
    expect(second.body.feed).toHaveLength(5)
    const firstIds = first.body.feed.map((f: any) => f.post.uri)
    const secondIds = second.body.feed.map((f: any) => f.post.uri)
    expect(firstIds.filter((u: string) => secondIds.includes(u))).toEqual([])
  })

  it('getActorLikes returns the liked posts, newest like first', async () => {
    const {fetch} = makeFake({
      profiles: [ME_ROW, PEER_ROW],
      posts: [
        post({
          id: 'p-1',
          created_at: '2026-12-10T00:00:00Z',
          record: {
            $type: 'app.bsky.feed.post',
            text: 'one',
            createdAt: '2026-12-10T00:00:00Z',
          },
        }),
        post({
          id: 'p-2',
          author_id: PEER,
          created_at: '2026-12-09T00:00:00Z',
          record: {
            $type: 'app.bsky.feed.post',
            text: 'two',
            createdAt: '2026-12-09T00:00:00Z',
          },
        }),
      ],
      likes: [
        {actor_id: ME, post_id: 'p-2', created_at: '2026-12-11T02:00:00Z'},
        {actor_id: ME, post_id: 'p-1', created_at: '2026-12-11T01:00:00Z'},
      ],
    })
    const session = makeSession(fetch)

    const res = await session.fetchHandler(
      `/xrpc/app.bsky.feed.getActorLikes?actor=${encodeURIComponent(MY_DID)}`,
      {method: 'GET'},
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    // The tab used to 501 and render nothing; it must now be a real feed.
    expect(body.feed).toHaveLength(2)
    expect(body.feed[0].post.uri).toContain('p-2')
    expect(body.feed[1].post.uri).toContain('p-1')
  })

  it('getActorLikes reads another actor by DID and by handle', async () => {
    const {fetch} = makeFake({
      profiles: [ME_ROW, PEER_ROW],
      posts: [
        post({
          id: 'p-1',
          created_at: '2026-12-10T00:00:00Z',
          record: {
            $type: 'app.bsky.feed.post',
            text: 'one',
            createdAt: '2026-12-10T00:00:00Z',
          },
        }),
      ],
      likes: [
        {actor_id: PEER, post_id: 'p-1', created_at: '2026-12-11T01:00:00Z'},
      ],
    })
    const session = makeSession(fetch)

    for (const actor of [didForUser(PEER), 'grace.naalya.ug']) {
      const res = await session.fetchHandler(
        `/xrpc/app.bsky.feed.getActorLikes?actor=${encodeURIComponent(actor)}`,
        {method: 'GET'},
      )
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.feed).toHaveLength(1)
    }
  })

  it('getActorLikes is an empty page when nothing was liked', async () => {
    const {fetch} = makeFake({profiles: [ME_ROW], posts: []})
    const session = makeSession(fetch)

    const res = await session.fetchHandler(
      `/xrpc/app.bsky.feed.getActorLikes?actor=${encodeURIComponent(MY_DID)}`,
      {method: 'GET'},
    )
    expect(res.status).toBe(200)
    expect((await res.json()).feed).toEqual([])
  })

  it('profile counts come from the database, not a placeholder', async () => {
    // The counts RPC is the one the header renders.
    const fake = makeFake({profiles: [ME_ROW], posts: POSTS})
    const calls = fake.calls
    const session = makeSession(fake.fetch)
    await session.fetchHandler(
      `/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(MY_DID)}`,
      {method: 'GET'},
    )
    expect(
      calls.some(c => c.path === '/rest/v1/rpc/chapchap_profile_counts'),
    ).toBe(true)
  })
})
