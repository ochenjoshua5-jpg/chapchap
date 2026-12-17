jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')
import {didForUser} from './auth'
import {ChapChapSession} from './ChapChapSession'

const ME = '11111111-1111-4111-8111-111111111111'
const SCHOOL_A = '33333333-3333-4333-8333-333333333333'
const SCHOOL_B = '44444444-4444-4444-8444-444444444444'
const MY_DID = didForUser(ME)

/*
 * The reported bug: one profile that belongs to two schools saw its own post
 * twice. Two things could produce that, and both are covered here.
 *
 *   1. A retried createRecord that inserted a second row. The engine sent
 *      `on_conflict=id` without `Prefer: resolution=ignore-duplicates`, so
 *      PostgREST emitted a plain INSERT and the retry either raised 23505 or -
 *      if the first request had actually landed - left two rows behind.
 *   2. A read that fans a post out once per membership. `getTimeline` reads a
 *      single table with `select=*`, so it cannot join-fan; the test pins that
 *      down by giving the profile two memberships and asserting one post.
 */
type Row = Record<string, unknown>

/**
 * `supabaseFetch` hands `fetch` a `Headers` instance. The fake server reads the
 * upsert preference off the request, so normalise whichever shape arrives to a
 * lower-cased plain object.
 */
function normaliseHeaders(bag: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  const headers = bag as {get?: (k: string) => string | null}
  if (headers && typeof headers.get === 'function') {
    const keys = (bag as Headers).keys()
    for (const key of Array.from(keys)) {
      const value = headers.get?.(key)
      if (value != null) out[key.toLowerCase()] = value
    }
    return out
  }
  for (const [key, value] of Object.entries(
    (bag || {}) as Record<string, string>,
  )) {
    out[key.toLowerCase()] = value
  }
  return out
}

function harness(rows: Row[], options: {failFirstPostInsert?: boolean} = {}) {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'anon'
  const inserts: {url: string; headers: Record<string, string>; body: any}[] =
    []
  const stored: Row[] = [...rows]
  let postInsertCount = 0

  const fetch = async (input: any, init: any = {}) => {
    const raw = typeof input === 'string' ? input : String(input)
    const url = raw.replace(/^https?:\/\/[^/]+/, '')
    const [path = ''] = url.split('?')
    const method = (init?.method || 'GET').toUpperCase()
    // `supabaseFetch` hands `fetch` a real Headers instance, not a plain object.
    const headers = normaliseHeaders(init?.headers)
    const ok = (d: unknown, status = 200) =>
      new Response(JSON.stringify(d), {
        status,
        headers: {'Content-Type': 'application/json'},
      })

    if (path === '/auth/v1/user') return ok({id: ME})
    if (path === '/rest/v1/chapchap_profiles')
      return ok([
        {
          id: ME,
          school_id: SCHOOL_A,
          handle: 'me.naalya.ug',
          display_name: 'Me',
          role: 'student',
          verified: false,
          avatar_path: null,
          description: '',
          created_at: '2026-12-01T00:00:00Z',
        },
      ])
    /*
     * The same profile, enrolled at two schools. A `select=*` read of
     * `chapchap_profiles` returns the profile row with its *primary* school_id,
     * so membership never multiplies the row here - but a read that joined
     * memberships would return it twice, and this fixture is what makes the
     * assertion below meaningful.
     */
    if (path === '/rest/v1/chapchap_memberships')
      return ok([
        {profile_id: ME, school_id: SCHOOL_A, status: 'active'},
        {profile_id: ME, school_id: SCHOOL_B, status: 'active'},
      ])
    if (path === '/rest/v1/chapchap_schools')
      return ok([
        {id: SCHOOL_A, name: 'A', network_id: 'net-1'},
        {id: SCHOOL_B, name: 'B', network_id: 'net-1'},
      ])

    if (path === '/rest/v1/rpc/chapchap_following_posts') {
      return ok(stored.filter(row => row.author_id === ME))
    }
    if (path === '/rest/v1/chapchap_posts') {
      if (method === 'POST') {
        inserts.push({url, headers, body: JSON.parse(init.body)})
        postInsertCount++
        const row = JSON.parse(init.body)[0]
        const existing = stored.findIndex(r => r.id === row.id)
        // `Prefer: resolution=ignore-duplicates` makes this an upsert; without it
        // PostgREST raises 23505 on an existing id.
        if (existing >= 0) {
          if (headers.prefer !== 'resolution=ignore-duplicates') {
            return ok(
              {
                code: '23505',
                message: 'duplicate key value violates unique constraint',
              },
              409,
            )
          }
          // DO NOTHING preserves the existing row.
          return ok([], 201)
        }
        // Simulate the first write landing but the response being lost.
        stored.push({
          ...row,
          like_count: 0,
          repost_count: 0,
          reply_count: 0,
        })
        if (options.failFirstPostInsert && postInsertCount === 1) {
          return new Response('gateway timeout', {status: 504})
        }
        return ok([], 201)
      }
      return ok(stored)
    }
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
  return {session, inserts, stored}
}

const createPost = (session: ChapChapSession, record: unknown, rkey?: string) =>
  session.fetchHandler('/xrpc/com.atproto.repo.createRecord', {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({
      repo: MY_DID,
      collection: 'app.bsky.feed.post',
      ...(rkey ? {rkey} : {}),
      record,
    }),
  })

const post = (text: string) => ({
  $type: 'app.bsky.feed.post',
  text,
  createdAt: '2026-12-12T00:00:00Z',
})

it('posting sends the upsert header PostgREST needs', async () => {
  const {session, inserts} = harness([])
  const res = await createPost(session, post('hello'))
  expect(res.status).toBe(200)
  expect(inserts).toHaveLength(1)
  expect(inserts[0].url).toContain('on_conflict=id')
  // Without this the `on_conflict` is inert and a retry raises 23505.
  expect(inserts[0].headers.prefer).toBe('resolution=ignore-duplicates')
})

it('a retried create with the same rkey does not create a second post', async () => {
  const {session, stored} = harness([])
  const rkey = 'aaaaaaaa-1111-4111-8111-111111111111'
  const first = await createPost(session, post('hello'), rkey)
  expect(first.status).toBe(200)
  // The client retries the identical request - same rkey, same record.
  const second = await createPost(session, post('hello'), rkey)
  expect(second.status).toBe(200)
  expect(stored.filter(r => r.id === rkey)).toHaveLength(1)
  // Both attempts must have returned the same URI, or the UI would key the post
  // twice in its cache.
  const a = await first.json()
  const b = await second.json()
  expect(a.uri).toBe(b.uri)
})

it('a post by a twice-enrolled profile appears once in its own profile feed', async () => {
  const {session, stored} = harness([])
  const rkey = 'bbbbbbbb-2222-4222-8222-222222222222'
  await createPost(session, post('double membership'), rkey)

  const res = await session.fetchHandler(
    `/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(MY_DID)}&limit=30`,
  )
  expect(res.status).toBe(200)
  const body = await res.json()
  // Two memberships must not double the post.
  expect(body.feed).toHaveLength(1)
  expect(body.feed[0].post.uri).toContain(rkey)
  expect(stored).toHaveLength(1)
})

it('a post by a twice-enrolled profile appears once in the school feed', async () => {
  const {session, stored} = harness([])
  const rkey = 'cccccccc-3333-4333-8333-333333333333'
  await createPost(session, post('school feed'), rkey)

  const res = await session.fetchHandler(
    '/xrpc/app.bsky.feed.getTimeline?limit=30',
  )
  expect(res.status).toBe(200)
  const body = await res.json()
  const mine = body.feed.filter(
    (item: any) => item.post?.uri?.includes(rkey) ?? false,
  )
  expect(mine).toHaveLength(1)
  expect(stored).toHaveLength(1)
})

it('a lost response and a retry still leave exactly one post', async () => {
  // The first insert lands but its response is lost; the client retries.
  const {session, stored} = harness([], {failFirstPostInsert: true})
  const rkey = 'dddddddd-4444-4444-8444-444444444444'
  const first = await createPost(session, post('retry me'), rkey)
  expect(first.status).not.toBe(200)
  const second = await createPost(session, post('retry me'), rkey)
  expect(second.status).toBe(200)
  expect(stored.filter(r => r.id === rkey)).toHaveLength(1)
})
