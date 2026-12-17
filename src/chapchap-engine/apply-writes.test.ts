jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')

import {ChapChapSession} from './ChapChapSession'
import {didForUser} from './auth'
import {createChapchapData} from './data'

const URL = 'https://proj.supabase.co'
const ANON = 'anon'
const TOKEN = 'user-token'
const USER_ID = '11111111-1111-4111-8111-111111111111'
const DID = didForUser(USER_ID)

type Captured = {
  method: string
  path: string
  query: Map<string, string>
  body?: any
}
type PostRow = {
  id: string
  author_id: string
  text: string
  root_id: string | null
  reply_to_id: string | null
  record: unknown
}

/** Minimal stand-in for the PostgREST endpoints the engine touches on write. */
function makeFetch() {
  const captured: Captured[] = []
  const posts = new Map<string, PostRow>()

  const fetch: typeof globalThis.fetch = async (input, init) => {
    // react-native's URL polyfill is not constructible under jest, so parse
    // the Supabase URL by hand (same approach as data.test.ts).
    const raw = typeof input === 'string' ? input : String(input)
    const [beforeQuery = '', query = ''] = raw.split('?')
    const path = beforeQuery.replace(/^https?:\/\/[^/]+/, '')
    const query0 = new Map<string, string>()
    for (const part of query.split('&')) {
      if (!part) continue
      const [k, v] = part.split('=')
      query0.set(k, v ? decodeURIComponent(v) : '')
    }
    const method = (init?.method ?? 'GET').toUpperCase()
    let body: any
    if (init?.body) body = JSON.parse(String(init.body))
    captured.push({method, path, query: query0, body})

    const ok = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: {'Content-Type': 'application/json'},
      })

    if (path === '/auth/v1/user') return ok({id: USER_ID})
    if (path.startsWith('/rest/v1/chapchap_profiles')) {
      return ok([
        {
          id: USER_ID,
          school_id: 'school-1',
          handle: 'alice.naalyass.ug',
          display_name: 'Alice',
          role: 'student',
          verified: false,
          created_at: '2026-12-07T00:00:00Z',
        },
      ])
    }
    if (path.startsWith('/rest/v1/chapchap_posts')) {
      if (method === 'POST') {
        for (const row of body as PostRow[]) posts.set(row.id, row)
        return ok([], 201)
      }
      // select=author_id&id=eq.<id> — the reply-parent existence check.
      const filter = query0.get('id') ?? ''
      const id = filter.replace(/^eq\./, '')
      const row = posts.get(id)
      return ok(row ? [{author_id: row.author_id}] : [])
    }
    if (path.startsWith('/rest/v1/chapchap_notifications')) return ok([], 201)
    return ok([])
  }

  return {fetch, captured, posts}
}

function postWrite(collection: string, rkey: string, value: unknown) {
  return {
    $type: 'com.atproto.repo.applyWrites#create',
    collection,
    rkey,
    value,
  }
}

describe('ChapChap applyWrites', () => {
  it('creates a post and reports the URI the row lives at', async () => {
    const {fetch, posts} = makeFetch()
    const engine = createChapchapData(URL, ANON, fetch)
    const rkey = crypto.randomUUID()

    const {results} = await engine.applyWrites(
      {
        writes: [
          postWrite('app.bsky.feed.post', rkey, {
            $type: 'app.bsky.feed.post',
            text: 'hello',
            createdAt: '2026-12-08T00:00:00.000Z',
          }),
        ],
      },
      TOKEN,
    )

    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({
      $type: 'com.atproto.repo.applyWrites#createResult',
      uri: `at://${DID}/app.bsky.feed.post/${rkey}`,
    })
    expect(posts.get(rkey)?.text).toBe('hello')
  })

  it('stores root_id and reply_to_id parsed from the reply refs', async () => {
    const {fetch, posts} = makeFetch()
    const engine = createChapchapData(URL, ANON, fetch)
    const rootId = crypto.randomUUID()
    const parentId = crypto.randomUUID()
    const replyId = crypto.randomUUID()

    // The parent has to exist for the reply to be accepted.
    posts.set(parentId, {
      id: parentId,
      author_id: '22222222-2222-4222-8222-222222222222',
      text: 'parent',
      root_id: null,
      reply_to_id: null,
      record: {},
    })
    posts.set(rootId, {
      id: rootId,
      author_id: USER_ID,
      text: 'root',
      root_id: null,
      reply_to_id: null,
      record: {},
    })

    await engine.applyWrites(
      {
        writes: [
          postWrite('app.bsky.feed.post', replyId, {
            $type: 'app.bsky.feed.post',
            text: 'a reply',
            createdAt: '2026-12-08T00:00:00.000Z',
            reply: {
              root: {
                uri: `at://${DID}/app.bsky.feed.post/${rootId}`,
                cid: 'bafyroot',
              },
              parent: {
                uri: `at://${DID}/app.bsky.feed.post/${parentId}`,
                cid: 'bafyparent',
              },
            },
          }),
        ],
      },
      TOKEN,
    )

    const row = posts.get(replyId)
    expect(row?.root_id).toBe(rootId)
    expect(row?.reply_to_id).toBe(parentId)
  })

  it('surfaces blocked-language database rejections as a user-facing 400', async () => {
    const {fetch} = makeFetch()
    const rejectingFetch: typeof globalThis.fetch = async (input, init) => {
      if (
        String(input).includes('/rest/v1/chapchap_posts') &&
        (init?.method ?? 'GET').toUpperCase() === 'POST'
      ) {
        return new Response(
          JSON.stringify({
            code: 'P0001',
            message: 'Please remove offensive language',
          }),
          {status: 400, headers: {'Content-Type': 'application/json'}},
        )
      }
      return fetch(input, init)
    }
    const session = new ChapChapSession(
      {
        accessJwt: 'access',
        refreshJwt: 'refresh',
        did: DID,
        handle: 'alice.naalyass.ug',
        email: 'alice@example.test',
        emailConfirmed: true,
        active: true,
      } as never,
      {fetch: rejectingFetch} as never,
    )

    const response = await session.fetchHandler(
      '/xrpc/com.atproto.repo.applyWrites',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${TOKEN}`,
        },
        body: JSON.stringify({
          repo: DID,
          writes: [
            postWrite('app.bsky.feed.post', crypto.randomUUID(), {
              $type: 'app.bsky.feed.post',
              text: 'blocked text',
              createdAt: '2026-12-08T00:00:00.000Z',
            }),
          ],
        }),
      },
    )

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({
      error: 'InvalidRequest',
      message: 'Please remove offensive language',
    })
  })

  it('refuses an unsupported collection before writing anything', async () => {
    const {fetch, captured, posts} = makeFetch()
    const session = new ChapChapSession(
      {
        accessJwt: 'access',
        refreshJwt: 'refresh',
        did: DID,
        handle: 'alice.naalyass.ug',
        email: 'alice@example.test',
        emailConfirmed: true,
        active: true,
      } as never,
      {fetch} as never,
    )

    const res = await session.fetchHandler(
      '/xrpc/com.atproto.repo.applyWrites',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${TOKEN}`,
        },
        body: JSON.stringify({
          repo: DID,
          writes: [
            postWrite('app.bsky.feed.post', crypto.randomUUID(), {
              $type: 'app.bsky.feed.post',
              text: 'first',
              createdAt: '2026-12-08T00:00:00.000Z',
            }),
            postWrite('app.bsky.feed.threadgate', crypto.randomUUID(), {
              $type: 'app.bsky.feed.threadgate',
            }),
          ],
        }),
      },
    )

    expect(res.status).toBe(501)
    await expect(res.json()).resolves.toEqual({
      error: 'MethodNotImplemented',
      message: 'app.bsky.feed.threadgate (applyWrites)',
    })
    // Nothing was written and the profile was never even looked up.
    expect(captured).toHaveLength(0)
    expect(posts.size).toBe(0)
  })

  it('refuses to update a record type that is create/delete only', async () => {
    const {fetch, captured} = makeFetch()
    const session = new ChapChapSession(
      {
        accessJwt: 'access',
        refreshJwt: 'refresh',
        did: DID,
        handle: 'alice.naalyass.ug',
        email: 'alice@example.test',
        emailConfirmed: true,
        active: true,
      } as never,
      {fetch} as never,
    )

    const res = await session.fetchHandler(
      '/xrpc/com.atproto.repo.applyWrites',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${TOKEN}`,
        },
        body: JSON.stringify({
          repo: DID,
          writes: [
            {
              $type: 'com.atproto.repo.applyWrites#update',
              collection: 'app.bsky.feed.like',
              rkey: crypto.randomUUID(),
              value: {$type: 'app.bsky.feed.like'},
            },
          ],
        }),
      },
    )

    expect(res.status).toBe(501)
    expect(captured).toHaveLength(0)
  })

  it('rejects a reply whose parent post does not exist', async () => {
    const {fetch, posts} = makeFetch()
    const engine = createChapchapData(URL, ANON, fetch)
    const replyId = crypto.randomUUID()

    await expect(
      engine.createRecord(
        {
          collection: 'app.bsky.feed.post',
          rkey: replyId,
          record: {
            $type: 'app.bsky.feed.post',
            text: 'orphan',
            createdAt: '2026-12-08T00:00:00.000Z',
            reply: {
              root: {
                uri: `at://${DID}/app.bsky.feed.post/${crypto.randomUUID()}`,
                cid: 'bafy',
              },
              parent: {
                uri: `at://${DID}/app.bsky.feed.post/${crypto.randomUUID()}`,
                cid: 'bafy',
              },
            },
          },
        },
        TOKEN,
      ),
    ).rejects.toThrow('Reply parent post not found')

    expect(posts.size).toBe(0)
  })
})
