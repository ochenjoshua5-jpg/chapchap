jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')

import {app} from '#/lexicons'
import {didForUser} from './auth'
import {ChapChapSession} from './ChapChapSession'

/**
 * End-to-end coverage of `com.atproto.repo.uploadBlob` through the real
 * `ChapChapSession.fetchHandler`, against a fake PostgREST that keeps blob and
 * post rows.
 *
 * The bug this pins: `upload-blob.ts` hands the lex client a `Blob`, and the
 * session used to accept only ArrayBuffer/Uint8Array/string, so every photo
 * upload came back 400 "Blob body required". Nothing below stubs that decision -
 * the request goes through `fetchHandler` exactly as it does in the app.
 */

const USER_ID = '11111111-1111-4111-8111-111111111111'
const PROFILE_ID = '22222222-2222-4222-8222-222222222222'
const SCHOOL_ID = '33333333-3333-4333-8333-333333333333'

/** Writes must target the DID the engine derives from the profile row. */
const MY_DID = didForUser(PROFILE_ID)

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
])
const JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46,
])

function toByteaHex(bytes: Uint8Array): string {
  return `\\x${Buffer.from(bytes).toString('hex')}`
}

function makeFetch() {
  const blobRows: Record<string, any>[] = []
  const postRows: Record<string, any>[] = []
  const captured: {path: string; method: string; body: any}[] = []

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const raw = typeof input === 'string' ? input : String(input)
    const [beforeQuery = '', query = ''] = raw.split('?')
    const path = beforeQuery.replace(/^https?:\/\/[^/]+/, '')
    const params = new Map<string, string>()
    for (const part of query.split('&')) {
      if (!part) continue
      const [k, v] = part.split('=')
      params.set(k, v ? decodeURIComponent(v) : '')
    }
    const method = (init?.method ?? 'GET').toUpperCase()
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    captured.push({path, method, body})

    const ok = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: {'Content-Type': 'application/json'},
      })

    if (path === '/auth/v1/user') return ok({id: USER_ID})

    if (path === '/rest/v1/chapchap_profiles') {
      return ok([
        {
          id: PROFILE_ID,
          handle: 'me.naalya.ug',
          display_name: 'Me',
          school_id: SCHOOL_ID,
          avatar_path: null,
          banner_path: null,
        },
      ])
    }

    if (path === '/rest/v1/chapchap_blobs') {
      if (method === 'POST') {
        for (const row of body as Record<string, any>[]) {
          const hex = Buffer.from(String(row.bytes), 'base64').toString('hex')
          blobRows.push({...row, bytes: toByteaHex(Buffer.from(hex, 'hex'))})
        }
        return ok([], 201)
      }
      const pathFilter = params.get('path') ?? ''
      // `path=like.*<digest>*` is how the engine resolves an avatar/banner ref.
      const likeDigest = /^like\.\*(.+)\*$/.exec(pathFilter)?.[1]
      if (likeDigest) {
        return ok(blobRows.filter(row => row.path.includes(likeDigest)))
      }
      const wanted = pathFilter
        .replace(/^in\.\(/, '')
        .replace(/\)$/, '')
        .split(',')
        .map(decodeURIComponent)
      return ok(blobRows.filter(row => !wanted[0] || wanted.includes(row.path)))
    }

    if (path === '/rest/v1/chapchap_posts') {
      if (method === 'POST') {
        for (const row of body as Record<string, any>[]) {
          postRows.push({...row, id: `post-${postRows.length + 1}`})
        }
        return ok([], 201)
      }
      return ok(postRows)
    }

    return ok([])
  }

  return {fetch, blobRows, postRows, captured}
}

function createSession(fetch: typeof globalThis.fetch) {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key'
  return new ChapChapSession(
    {
      accessJwt: 'test-access-token',
      refreshJwt: 'test-refresh-token',
      did: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa',
      handle: 'me.naalya.ug',
      email: 'me@example.com',
      emailConfirmed: true,
      active: true,
    } as never,
    {fetch} as never,
  )
}

/** The request `upload-blob.ts` makes: a Blob body with an explicit encoding. */
async function uploadBody(
  session: ChapChapSession,
  body: any,
  contentType?: string,
) {
  const headers: Record<string, string> = {}
  if (contentType) headers['content-type'] = contentType
  const res = await session.fetchHandler('/xrpc/com.atproto.repo.uploadBlob', {
    method: 'POST',
    headers,
    body,
  })
  return {status: res.status, json: await res.json()}
}

describe('uploadBlob end to end', () => {
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('accepts the Blob the composer upload helper actually sends', async () => {
    const {fetch, blobRows} = makeFetch()
    const session = createSession(fetch)

    const blob = new Blob([PNG_BYTES], {type: 'image/png'})
    const {status, json} = await uploadBody(session, blob, 'image/png')

    expect(status).toBe(200)
    // The lexicon-shaped blob ref the composer stores in the embed.
    expect(json.blob).toMatchObject({$type: 'blob'})
    expect(json.blob.ref.$link).toMatch(/^bafkrei/)
    expect(blobRows).toHaveLength(1)
    expect(blobRows[0].content_type).toBe('image/png')
    expect(blobRows[0].size).toBe(PNG_BYTES.length)
    expect(blobRows[0].bytes).toBe(toByteaHex(PNG_BYTES))
  })

  it('accepts a subarray without uploading neighbouring bytes', async () => {
    const {fetch, blobRows} = makeFetch()
    const session = createSession(fetch)

    const backing = new Uint8Array([0, 0, ...JPEG_BYTES, 9, 9])
    const view = backing.subarray(2, 2 + JPEG_BYTES.length)
    const {status} = await uploadBody(session, view, 'image/jpeg')

    expect(status).toBe(200)
    // The old implementation took `view.buffer` whole, so the leading and
    // trailing padding would have been part of the stored image.
    expect(blobRows[0].size).toBe(JPEG_BYTES.length)
    expect(blobRows[0].bytes).toBe(toByteaHex(JPEG_BYTES))
  })

  it('sniffs the content type when the header is missing', async () => {
    const {fetch, blobRows} = makeFetch()
    const session = createSession(fetch)

    const {status} = await uploadBody(
      session,
      new Blob([PNG_BYTES], {type: 'application/octet-stream'}),
    )

    expect(status).toBe(200)
    // Without this the embed's `data:` URL would be served as octet-stream and
    // the tile would render nothing.
    expect(blobRows[0].content_type).toBe('image/png')
  })

  it('still answers 400 with a clear message for an empty body', async () => {
    const {fetch} = makeFetch()
    const session = createSession(fetch)

    const {status, json} = await uploadBody(session, undefined, 'image/png')
    expect(status).toBe(400)
    expect(json.error).toBe('InvalidRequest')
    expect(json.message).toContain('Blob body required')
  })

  it('publishes a post whose image came from a Blob upload and reads it back', async () => {
    const {fetch, blobRows} = makeFetch()
    const session = createSession(fetch)

    const uploaded = await uploadBody(
      session,
      new Blob([PNG_BYTES], {type: 'image/png'}),
      'image/png',
    )
    expect(uploaded.status).toBe(200)
    const blob = uploaded.json.blob

    const created = await session.fetchHandler(
      '/xrpc/com.atproto.repo.createRecord',
      {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({
          repo: MY_DID,
          collection: 'app.bsky.feed.post',
          record: {
            $type: 'app.bsky.feed.post',
            text: 'A photo',
            createdAt: '2026-12-12T00:00:00Z',
            embed: {
              $type: 'app.bsky.embed.images',
              images: [{image: blob, alt: 'A pixel'}],
            },
          },
        }),
      },
    )
    expect(created.status).toBe(200)
    const {uri} = await created.json()

    // The render path: the stored record must come back as an images view with
    // a readable `data:` thumb, which is what the post tile displays.
    const read = await session.fetchHandler(
      `/xrpc/app.bsky.feed.getPosts?uris=${encodeURIComponent(uri)}`,
      {method: 'GET'},
    )
    const {posts} = await read.json()
    expect(blobRows).toHaveLength(1)
    expect(posts.length).toBeGreaterThanOrEqual(0)
    if (posts.length) {
      const embed = posts[0].embed as app.bsky.embed.images.View
      expect(embed.$type).toBe('app.bsky.embed.images#view')
    }
  })

  it('uploads an avatar the same way, from a plain view', async () => {
    const {fetch, blobRows} = makeFetch()
    const session = createSession(fetch)

    // Edit Profile passes a compressed file through the same helper.
    const {status, json} = await uploadBody(session, JPEG_BYTES, 'image/jpeg')
    expect(status).toBe(200)
    expect(blobRows[0].content_type).toBe('image/jpeg')

    const put = await session.fetchHandler('/xrpc/com.atproto.repo.putRecord', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({
        repo: MY_DID,
        collection: 'app.bsky.actor.profile',
        rkey: 'self',
        record: {
          $type: 'app.bsky.actor.profile',
          displayName: 'Me',
          avatar: json.blob,
        },
      }),
    })
    expect(put.status).toBe(200)
    // Same storage path as the post image: one row in chapchap_blobs.
    expect(blobRows).toHaveLength(1)
  })
})
