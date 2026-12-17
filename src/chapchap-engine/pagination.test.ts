jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')
import {didForUser} from './auth'
import {ChapChapSession} from './ChapChapSession'

const ME = '11111111-1111-4111-8111-111111111111'
const SCHOOL = '33333333-3333-4333-8333-333333333333'
const MY_DID = didForUser(ME)

/*
 * End of the feed is the one place pagination can invent an error: an empty
 * page with no cursor is a normal answer, and the client's `getNextPageParam`
 * stops on a missing cursor. If the engine ever returned a cursor alongside an
 * empty page, the app would page through the tail forever - which is exactly the
 * "spinner never stops / toast on end of feed" symptom this covers.
 */
function makeSession(rows: unknown[]) {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'anon'
  const seen: string[] = []
  const fetch = async (input: any, init: any = {}) => {
    const raw = typeof input === 'string' ? input : String(input)
    const [path = ''] = raw.replace(/^https?:\/\/[^/]+/, '').split('?')
    seen.push(raw.replace(/^https?:\/\/[^/]+/, ''))
    const ok = (d: unknown) =>
      new Response(JSON.stringify(d), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      })
    if (path === '/auth/v1/user') return ok({id: ME})
    if (path === '/rest/v1/chapchap_profiles')
      return ok([
        {
          id: ME,
          school_id: SCHOOL,
          handle: 'me.naalya.ug',
          display_name: 'Me',
          role: 'student',
          verified: false,
          avatar_path: null,
          description: '',
          created_at: '2026-12-01T00:00:00Z',
        },
      ])
    if (path === '/rest/v1/chapchap_schools')
      return ok([{id: SCHOOL, name: 'N', network_id: 'net-1'}])
    if (path === '/rest/v1/rpc/chapchap_following_posts') {
      const body = JSON.parse(init.body ?? '{}')
      let page = [...(rows as any[])].sort(
        (a, b) =>
          String(b.created_at).localeCompare(String(a.created_at)) ||
          String(b.id).localeCompare(String(a.id)),
      )
      if (body.p_cursor_created_at) {
        page = page.filter(row =>
          body.p_cursor_id
            ? [row.created_at, row.id].join('|') <
              [body.p_cursor_created_at, body.p_cursor_id].join('|')
            : row.created_at < body.p_cursor_created_at,
        )
      }
      if (body.p_since_created_at) {
        page = page.filter(row => row.created_at > body.p_since_created_at)
      }
      return ok(page.slice(0, body.p_limit))
    }
    if (path === '/rest/v1/chapchap_posts') return ok(rows)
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
  return {session, seen}
}

const call = (session: ChapChapSession, query: string) =>
  session.fetchHandler(`/xrpc/app.bsky.feed.getTimeline${query}`)

it('an exhausted feed returns an empty page and no cursor', async () => {
  const {session} = makeSession([])
  const res = await call(session, '?limit=30')
  expect(res.status).toBe(200)
  const body = await res.json()
  expect(body.feed).toEqual([])
  // No cursor is what stops the client paging further.
  expect(body.cursor).toBeUndefined()
})

it('paging past the end returns empty, not an error', async () => {
  // A cursor pointing at a timestamp older than every row: the honest answer is
  // an empty page, never a 4xx/5xx.
  const {session} = makeSession([])
  const res = await call(
    session,
    '?limit=30&cursor=2000-01-01T00%3A00%3A00.000Z',
  )
  expect(res.status).toBe(200)
  const body = await res.json()
  expect(body.feed).toEqual([])
  expect(body.cursor).toBeUndefined()
})

it('a full page carries a cursor so the client can continue', async () => {
  const rows = Array.from({length: 2}, (_, i) => ({
    id: `0000000${i}-1111-4111-8111-111111111111`,
    author_id: ME,
    body: `post ${i}`,
    text: `post ${i}`,
    record: {
      $type: 'app.bsky.feed.post',
      text: `post ${i}`,
      createdAt: `2026-12-0${i + 1}T00:00:00Z`,
    },
    feed_topic: 'general',
    root_id: null,
    reply_to_id: null,
    quote_id: null,
    like_count: 0,
    repost_count: 0,
    reply_count: 0,
    created_at: `2026-12-0${i + 1}T00:00:00Z`,
  }))
  const {session} = makeSession(rows)
  const res = await call(session, '?limit=2')
  const body = await res.json()
  expect(body.feed).toHaveLength(2)
  expect(typeof body.cursor).toBe('string')
})
