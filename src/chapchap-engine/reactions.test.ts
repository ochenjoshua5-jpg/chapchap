jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')
import {didForUser} from './auth'
import {ChapChapSession} from './ChapChapSession'

const ME = '11111111-1111-4111-8111-111111111111'
const PEER = '22222222-2222-4222-8222-222222222222'
const SCHOOL = '33333333-3333-4333-8333-333333333333'
const MY_DID = didForUser(ME)
const PEER_DID = didForUser(PEER)
const POST = 'aaaaaaaa-1111-4111-8111-111111111111'
// `app.bsky.feed.like`/`repost` validate their subject cid, so it has to parse.
const REAL_CID = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'

/*
 * Follow, unfollow, like and repost each produce their own toast when they fail,
 * so each one is driven here through the real `fetchHandler` and the real
 * `@bsky/sdk` request shape. These are the calls that used to fail every time:
 *
 *   * unfollow sent `repo` = the *followed* user's did (`@bsky/sdk`'s
 *     `deleteFollow` derives it from the record URI), and `deleteRecord`
 *     rejected any repo that was not the caller's own;
 *   * like/repost/follow inserts sent `on_conflict` without
 *     `Prefer: resolution=merge-duplicates`, so a repeat raised 23505.
 */
type Row = Record<string, unknown>

function harness() {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'anon'
  const state = {
    follows: [] as Row[],
    likes: [] as Row[],
    reposts: [] as Row[],
    posts: [] as Row[],
    calls: [] as {method: string; url: string; prefer?: string}[],
  }
  state.posts.push({
    id: POST,
    author_id: PEER,
    body: 'a post',
    text: 'a post',
    record: {
      $type: 'app.bsky.feed.post',
      text: 'a post',
      createdAt: '2026-12-01T00:00:00Z',
    },
    feed_topic: 'general',
    root_id: null,
    reply_to_id: null,
    quote_id: null,
    like_count: 0,
    repost_count: 0,
    reply_count: 0,
    created_at: '2026-12-01T00:00:00Z',
  })

  const profile = (id: string, handle: string) => ({
    id,
    school_id: SCHOOL,
    handle,
    display_name: handle,
    role: 'student',
    verified: false,
    avatar_path: null,
    description: '',
    created_at: '2026-12-01T00:00:00Z',
  })

  const fetch = async (input: any, init: any = {}) => {
    const url = String(input).replace(/^https?:\/\/[^/]+/, '')
    const [path = ''] = url.split('?')
    const method = (init?.method || 'GET').toUpperCase()
    const headerBag = init?.headers || {}
    const get = (k: string) =>
      typeof headerBag.get === 'function'
        ? headerBag.get(k)
        : (headerBag[k] ?? headerBag[k.toLowerCase()])
    state.calls.push({method, url, prefer: get('Prefer')})

    const ok = (d: unknown, status = 200) =>
      new Response(JSON.stringify(d), {
        status,
        headers: {'Content-Type': 'application/json'},
      })
    /*
     * Both resolutions turn a conflicting insert into a no-op, and the real
     * server distinguishes them by privilege, which this fake cannot model:
     * merge-duplicates emits ON CONFLICT DO UPDATE (needs UPDATE), while
     * ignore-duplicates emits DO NOTHING (needs only INSERT). What the fake
     * *can* model is that either one suppresses 23505, and that neither is
     * optional.
     */
    const prefer = get('Prefer')
    const isResolved =
      prefer === 'resolution=merge-duplicates' ||
      prefer === 'resolution=ignore-duplicates'
    const upsert = (
      list: Row[],
      match: (r: Row) => boolean,
      row: Row,
    ): Response => {
      const at = list.findIndex(match)
      if (at >= 0) {
        // PostgREST raises 23505 unless a resolution preference is set.
        if (!isResolved) return ok({code: '23505'}, 409)
        return ok([], 201)
      }
      list.push(row)
      return ok([], 201)
    }
    /** PostgREST's `?col=eq.value` filters, which the deletes rely on. */
    const filters = Object.fromEntries(
      (url.split('?')[1] || '')
        .split('&')
        .filter(p => p.includes('=eq.'))
        .map(p => {
          const [k, v] = p.split('=eq.')
          return [k, decodeURIComponent(v)]
        }),
    )
    const del = (list: Row[], cols: string[]): Response => {
      const keep = list.filter(
        r => !cols.every(c => String(r[c]) === filters[c]),
      )
      list.length = 0
      list.push(...keep)
      return new Response(null, {status: 204})
    }

    if (path === '/auth/v1/user') return ok({id: ME})
    if (path === '/rest/v1/chapchap_profiles')
      return ok([profile(ME, 'me.naalya.ug'), profile(PEER, 'peer.naalya.ug')])
    if (path === '/rest/v1/chapchap_schools')
      return ok([{id: SCHOOL, name: 'N', network_id: 'net-1'}])

    if (path === '/rest/v1/chapchap_follows') {
      if (method === 'POST') {
        const row = JSON.parse(init.body)[0]
        return upsert(
          state.follows,
          r =>
            r.follower_id === row.follower_id &&
            r.followed_id === row.followed_id,
          row,
        )
      }
      if (method === 'DELETE')
        return del(state.follows, ['follower_id', 'followed_id'])
      return ok(state.follows)
    }
    if (path === '/rest/v1/chapchap_post_likes') {
      if (method === 'POST') {
        const row = JSON.parse(init.body)[0]
        return upsert(
          state.likes,
          r => r.actor_id === row.actor_id && r.post_id === row.post_id,
          row,
        )
      }
      if (method === 'DELETE') return del(state.likes, ['actor_id', 'post_id'])
      return ok(state.likes)
    }
    if (path === '/rest/v1/chapchap_post_reposts') {
      if (method === 'POST') {
        const row = JSON.parse(init.body)[0]
        return upsert(
          state.reposts,
          r => r.actor_id === row.actor_id && r.post_id === row.post_id,
          row,
        )
      }
      if (method === 'DELETE')
        return del(state.reposts, ['actor_id', 'post_id'])
      return ok(state.reposts)
    }
    if (path === '/rest/v1/chapchap_posts') return ok(state.posts)
    return ok([])
  }

  const session = new ChapChapSession(
    {
      accessJwt: 't',
      refreshJwt: 'r',
      did: MY_DID,
      handle: 'me.naalya.ug',
      email: 'm@x.test',
      emailConfirmed: true,
      active: true,
    } as never,
    {fetch} as never,
  )
  return {session, state}
}

const json = (session: ChapChapSession, nsid: string, body: unknown) =>
  session.fetchHandler(`/xrpc/${nsid}`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify(body),
  })

const followRecord = (subject: string) => ({
  $type: 'app.bsky.graph.follow',
  subject,
  createdAt: '2026-12-12T00:00:00Z',
})

it('follow succeeds and is idempotent when repeated', async () => {
  const {session, state} = harness()
  const first = await json(session, 'com.atproto.repo.createRecord', {
    repo: MY_DID,
    collection: 'app.bsky.graph.follow',
    record: followRecord(PEER_DID),
  })
  expect(first.status).toBe(200)
  expect(state.follows).toHaveLength(1)

  // Tapping follow twice must not 500 - and must not create a second row.
  const second = await json(session, 'com.atproto.repo.createRecord', {
    repo: MY_DID,
    collection: 'app.bsky.graph.follow',
    record: followRecord(PEER_DID),
  })
  expect(second.status).toBe(200)
  expect(state.follows).toHaveLength(1)
})

it('unfollows using the URI returned by createRecord', async () => {
  const {session, state} = harness()
  const created = await json(session, 'com.atproto.repo.createRecord', {
    repo: MY_DID,
    collection: 'app.bsky.graph.follow',
    record: followRecord(PEER_DID),
  })
  expect(created.status).toBe(200)
  const {uri} = await created.json()
  expect(uri).toBe(`at://${MY_DID}/app.bsky.graph.follow/${PEER}`)
  const [, repo, collection, rkey] = /^at:\/\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(
    uri,
  )!
  const deleted = await json(session, 'com.atproto.repo.deleteRecord', {
    repo,
    collection,
    rkey,
  })
  expect(deleted.status).toBe(200)
  expect(state.follows).toHaveLength(0)
})

it('unfollow succeeds when the client sends the subject as the repo', async () => {
  const {session, state} = harness()
  await json(session, 'com.atproto.repo.createRecord', {
    repo: MY_DID,
    collection: 'app.bsky.graph.follow',
    record: followRecord(PEER_DID),
  })
  expect(state.follows).toHaveLength(1)

  /*
   * Exactly what `@bsky/sdk` `deleteFollow` sends: the record URI is
   * `at://<followed did>/app.bsky.graph.follow/<rkey>`, so `repo` is the
   * *peer's* did, not ours. This used to throw "Cannot write to another
   * repository" every time.
   */
  const res = await json(session, 'com.atproto.repo.deleteRecord', {
    repo: PEER_DID,
    collection: 'app.bsky.graph.follow',
    rkey: PEER,
  })
  expect(res.status).toBe(200)
  expect(state.follows).toHaveLength(0)
})

it('like succeeds, is idempotent, and the count follows', async () => {
  const {session, state} = harness()
  const like = {
    repo: MY_DID,
    collection: 'app.bsky.feed.like',
    record: {
      $type: 'app.bsky.feed.like',
      subject: {
        uri: `at://${PEER_DID}/app.bsky.feed.post/${POST}`,
        cid: REAL_CID,
      },
      createdAt: '2026-12-12T00:00:00Z',
    },
  }
  const first = await json(session, 'com.atproto.repo.createRecord', like)
  expect(first.status).toBe(200)
  expect(state.likes).toHaveLength(1)

  const second = await json(session, 'com.atproto.repo.createRecord', like)
  expect(second.status).toBe(200)
  expect(state.likes).toHaveLength(1)

  // Unlike removes exactly the one row.
  const off = await json(session, 'com.atproto.repo.deleteRecord', {
    repo: MY_DID,
    collection: 'app.bsky.feed.like',
    rkey: POST,
  })
  expect(off.status).toBe(200)
  expect(state.likes).toHaveLength(0)
})

it('repost succeeds and is idempotent', async () => {
  const {session, state} = harness()
  const repost = {
    repo: MY_DID,
    collection: 'app.bsky.feed.repost',
    record: {
      $type: 'app.bsky.feed.repost',
      subject: {
        uri: `at://${PEER_DID}/app.bsky.feed.post/${POST}`,
        cid: REAL_CID,
      },
      createdAt: '2026-12-12T00:00:00Z',
    },
  }
  const first = await json(session, 'com.atproto.repo.createRecord', repost)
  expect(first.status).toBe(200)
  const second = await json(session, 'com.atproto.repo.createRecord', repost)
  expect(second.status).toBe(200)
  expect(state.reposts).toHaveLength(1)

  const off = await json(session, 'com.atproto.repo.deleteRecord', {
    repo: MY_DID,
    collection: 'app.bsky.feed.repost',
    rkey: POST,
  })
  expect(off.status).toBe(200)
  expect(state.reposts).toHaveLength(0)
})

/*
 * The preference has to be `ignore-duplicates`, not `merge-duplicates`.
 *
 * `merge-duplicates` becomes `ON CONFLICT DO UPDATE`, which needs UPDATE on the
 * assigned columns. Migration 001 grants `insert, delete` on follows, likes and
 * reposts, so on real Postgres every one of these writes was refused 42501 -
 * the fake PostgREST in this suite has no grants, so it answered 201 and the
 * bug shipped green. `ignore-duplicates` becomes `DO NOTHING`, which needs only
 * the INSERT that is actually granted.
 */
it('every core write uses ignore-duplicates, which needs no UPDATE grant', async () => {
  const {session, state} = harness()
  await json(session, 'com.atproto.repo.createRecord', {
    repo: MY_DID,
    collection: 'app.bsky.graph.follow',
    record: followRecord(PEER_DID),
  })
  const writes = state.calls.filter(c => c.method === 'POST')
  expect(writes.length).toBeGreaterThan(0)
  let checked = 0
  for (const write of writes) {
    if (write.url.includes('on_conflict=')) {
      expect(write.prefer).toBe('resolution=ignore-duplicates')
      checked++
    }
  }
  // Guard against the loop passing vacuously: the follow insert must be here.
  expect(checked).toBeGreaterThan(0)
})
