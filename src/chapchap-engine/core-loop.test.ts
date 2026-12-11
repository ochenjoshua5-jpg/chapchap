jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')

import {createHash} from 'node:crypto'

import {type app} from '#/lexicons'

import {didForUser} from './auth'
import {
  blobRefDigest,
  byteaToBase64,
  createChapchapData,
  digestFromBlobPath,
} from './data'

/**
 * Engine coverage for the core loop, against a fake PostgREST.
 *
 * `data.test.ts` already covers posts, likes, reposts, follows and preferences
 * with an older fake that answers every table with an empty list. The core-loop
 * work added school-scoped search, profile records, avatars and image posts,
 * all of which depend on what filters a query carries - so this file has its own
 * fake that *honours* the filters (`id=eq.`, `school_id=in.(...)`,
 * `follower_id=eq.` ...) and keeps mutable rows, which is what makes the
 * assertions about scoping real rather than decorative.
 */

const URL = 'https://proj.supabase.co'
const ANON = 'anon'
const TOKEN = 'viewer-token'

const NETWORK = 'net-1'
const SCHOOL_A = 'school-a'
const SCHOOL_B = 'school-b'

const ME = '11111111-1111-4111-8111-111111111111'
const PEER = '22222222-2222-4222-8222-222222222222'
const OTHER_SCHOOL = '33333333-3333-4333-8333-333333333333'

type Row = Record<string, any>

function pathOf(input: RequestInfo | URL) {
  const s = typeof input === 'string' ? input : String(input)
  const m = s.match(/(?:\/rest\/v1|\/auth\/v1)\/[^?]*/)
  return m ? m[0] : s
}
function queryOf(input: RequestInfo | URL) {
  const s = typeof input === 'string' ? input : String(input)
  const [, query = ''] = s.split('?')
  const params = new URLSearchParams(query)
  if (params.toString() === '' && query.includes('%')) {
    // PostgREST paths in the engine are hand-built with a few encoded commas.
    for (const part of query.split('&')) {
      const [k, v] = part.split('=')
      params.set(decodeURIComponent(k), decodeURIComponent(v ?? ''))
    }
  }
  return params
}

/** `in.(a,b)` / `eq.x` -> array of values to match against. */
function filterValues(param: string | null): string[] | null {
  if (param === null) return null
  if (param.startsWith('eq.')) return [param.slice(3)]
  if (param.startsWith('in.(')) {
    return param
      .slice(4, -1)
      .split(',')
      .map(v => v.replace(/^"|"$/g, ''))
  }
  return null
}

function matches(
  row: Row,
  params: URLSearchParams,
  column: string,
  key: string,
) {
  const values = filterValues(params.get(key))
  if (!values) return true
  return values.includes(String(row[column]))
}

type FakeOptions = {
  profiles: Row[]
  schools: Row[]
  follows?: Row[]
  posts?: Row[]
  likes?: Row[]
  reposts?: Row[]
  blobs?: Row[]
}

function makeFake(options: FakeOptions) {
  const state = {
    profiles: options.profiles.map(r => ({...r})),
    schools: options.schools.map(r => ({...r})),
    follows: (options.follows ?? []).map(r => ({...r})),
    posts: (options.posts ?? []).map(r => ({...r})),
    likes: (options.likes ?? []).map(r => ({...r})),
    reposts: (options.reposts ?? []).map(r => ({...r})),
    blobs: (options.blobs ?? []).map(r => ({...r})),
    captured: [] as {
      method: string
      path: string
      params: string
      body?: any
    }[],
  }

  const ok = (data: unknown) =>
    new Response(JSON.stringify(data), {
      status: 200,
      headers: {'Content-Type': 'application/json'},
    })

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const path = pathOf(input)
    const params = queryOf(input)
    const method = (init?.method ?? 'GET').toUpperCase()
    let body: unknown
    if (init?.body) body = JSON.parse(String(init.body))
    state.captured.push({method, path, params: params.toString(), body})

    if (path === '/auth/v1/user' && method === 'GET') {
      return ok({id: ME, email: 'me@example.test'})
    }

    if (path === '/rest/v1/chapchap_profiles' && method === 'GET') {
      // The engine asks for its own profile by id, or for a whole school list.
      return ok(
        state.profiles.filter(row => {
          if (!matches(row, params, 'id', 'id')) return false
          if (!matches(row, params, 'school_id', 'school_id')) return false
          if (!matches(row, params, 'id', 'id_eq_any')) return false
          return true
        }),
      )
    }
    if (path === '/rest/v1/chapchap_profiles' && method === 'PATCH') {
      const ids = filterValues(params.get('id')) ?? []
      for (const row of state.profiles) {
        if (ids.includes(row.id)) Object.assign(row, body as Row)
      }
      return ok([])
    }

    if (path === '/rest/v1/rpc/chapchap_profile_counts' && method === 'POST') {
      const ids = (body as {p_profile_ids?: string[]})?.p_profile_ids ?? []
      return ok(
        ids.flatMap(profileId => {
          if (!state.profiles.some(row => row.id === profileId)) return []
          return [
            {
              profile_id: profileId,
              followers_count: state.follows.filter(
                row => row.followed_id === profileId,
              ).length,
              follows_count: state.follows.filter(
                row => row.follower_id === profileId,
              ).length,
              posts_count: state.posts.filter(
                row => row.author_id === profileId,
              ).length,
            },
          ]
        }),
      )
    }
    if (path === '/rest/v1/chapchap_chat_declarations' && method === 'GET') {
      return ok([])
    }

    if (path === '/rest/v1/chapchap_schools' && method === 'GET') {
      return ok(
        state.schools.filter(row => {
          if (!matches(row, params, 'id', 'id')) return false
          if (!matches(row, params, 'network_id', 'network_id')) return false
          return true
        }),
      )
    }

    if (path === '/rest/v1/chapchap_follows' && method === 'GET') {
      return ok(
        state.follows.filter(row => {
          if (!matches(row, params, 'follower_id', 'follower_id')) return false
          if (!matches(row, params, 'followed_id', 'followed_id')) return false
          return true
        }),
      )
    }

    if (path === '/rest/v1/chapchap_posts' && method === 'GET') {
      return ok(
        state.posts.filter(row => {
          if (!matches(row, params, 'id', 'id')) return false
          if (!matches(row, params, 'author_id', 'author_id')) return false
          return true
        }),
      )
    }
    if (path === '/rest/v1/chapchap_posts' && method === 'POST') {
      for (const row of body as Row[]) state.posts.push({...row})
      return ok((body as Row[]).map(row => ({id: row.id})))
    }

    if (path === '/rest/v1/chapchap_post_likes' && method === 'GET') {
      return ok(
        state.likes.filter(row => matches(row, params, 'post_id', 'post_id')),
      )
    }
    if (path === '/rest/v1/chapchap_post_reposts' && method === 'GET') {
      return ok(
        state.reposts.filter(row => matches(row, params, 'post_id', 'post_id')),
      )
    }
    if (path === '/rest/v1/chapchap_blobs' && method === 'GET') {
      const byPath = filterValues(params.get('path'))
      const byOwner = filterValues(params.get('owner_id'))
      const or = params.get('or') ?? ''
      const digests = Array.from(or.matchAll(/\*([0-9a-f]{64})\*/g)).map(
        m => m[1],
      )
      return ok(
        state.blobs.filter(row => {
          if (byPath && !byPath.includes(row.path)) return false
          if (byOwner && !byOwner.includes(row.owner_id)) return false
          if (digests.length && !digests.some(d => row.path.includes(d))) {
            return false
          }
          return true
        }),
      )
    }
    if (path === '/rest/v1/chapchap_blobs' && method === 'POST') {
      // The client sends `bytes` as base64; a `bytea` column reads back as hex,
      // which is the conversion this fake has to imitate.
      for (const row of body as Row[]) {
        const hex = Buffer.from(String(row.bytes), 'base64').toString('hex')
        state.blobs.push({...row, bytes: toByteaHex(hex)})
      }
      return ok([])
    }
    if (path === '/rest/v1/chapchap_notifications') return ok([])
    if (path === '/rest/v1/chapchap_preferences' && method === 'GET')
      return ok([])

    return new Response('not found', {status: 404})
  }

  return {fetch, state}
}

const ME_ROW: Row = {
  id: ME,
  school_id: SCHOOL_A,
  handle: 'me.naalya.ug',
  display_name: 'Me',
  role: 'student',
  verified: false,
  avatar_path: null,
  description: '',
  created_at: '2026-12-01T00:00:00Z',
}
const PEER_ROW: Row = {
  id: PEER,
  school_id: SCHOOL_A,
  handle: 'grace.naalya.ug',
  display_name: 'Grace',
  role: 'prefect',
  verified: false,
  avatar_path: null,
  description: 'Debate club',
  created_at: '2026-12-01T00:00:00Z',
}
const OTHER_ROW: Row = {
  id: OTHER_SCHOOL,
  school_id: SCHOOL_B,
  handle: 'brian.kololo.ug',
  display_name: 'Brian',
  role: 'student',
  verified: false,
  avatar_path: null,
  description: '',
  created_at: '2026-12-01T00:00:00Z',
}

const SCHOOL_ROW: Row = {id: SCHOOL_A, name: 'Naalya SS', network_id: NETWORK}
const OTHER_SCHOOL_ROW: Row = {
  id: SCHOOL_B,
  name: 'Kololo SS',
  network_id: NETWORK,
}

/** The blob bytes PostgREST hands back for `bytea`: `\x` + hex. */
/** A `bytea` value as PostgREST hands it back: a backslash, `x`, then hex. */
function toByteaHex(hex: string) {
  return String.fromCharCode(92) + 'x' + hex
}

const PNG_BYTES = new Uint8Array([
  0x89,
  0x50,
  0x4e,
  0x47,
  ...new Array(28).fill(0),
])
const HEX_PNG = toByteaHex(
  Array.from(PNG_BYTES)
    .map(b => b.toString(16).padStart(2, '0'))
    .join(''),
)
const PNG_BASE64 = 'iVBORwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
/** The engine hashes the real bytes, so the fixture digest must too. */
const PNG_DIGEST = createHash('sha256').update(PNG_BYTES).digest('hex')
const LONG_DIGEST = PNG_DIGEST
const PNG_PATH = `${ME}/${PNG_DIGEST}.png`

describe('core loop engine', () => {
  function setup(extra: Partial<FakeOptions> = {}) {
    const fake = makeFake({
      profiles: [ME_ROW, PEER_ROW, OTHER_ROW],
      schools: [SCHOOL_ROW, OTHER_SCHOOL_ROW],
      ...extra,
    })
    globalThis.fetch = fake.fetch as any
    return {...fake, data: createChapchapData(URL, ANON)}
  }

  describe('searchActors', () => {
    it('returns only profiles from the caller’s own school', async () => {
      const {data} = setup()
      const result = await data.searchActors({q: ''}, TOKEN)
      const handles = result.actors.map(a => a.handle)
      expect(handles).toContain('grace.naalya.ug')
      expect(handles).toContain('me.naalya.ug')
      expect(handles).not.toContain('brian.kololo.ug')
    })

    it('matches display names and handles case-insensitively', async () => {
      const {data} = setup()
      const byName = await data.searchActors({q: 'GRACE'}, TOKEN)
      expect(byName.actors.map(a => a.handle)).toEqual(['grace.naalya.ug'])
      const byHandle = await data.searchActors({term: 'naalya'}, TOKEN)
      expect(byHandle.actors.length).toBe(2)
    })

    it('reports the viewer’s follow state so suggestions can exclude them', async () => {
      const {data} = setup({
        follows: [
          {
            follower_id: ME,
            followed_id: PEER,
            created_at: '2026-12-02T00:00:00Z',
          },
        ],
      })
      const result = await data.searchActors({q: ''}, TOKEN)
      const peer = result.actors.find(a => a.handle === 'grace.naalya.ug')
      const me = result.actors.find(a => a.handle === 'me.naalya.ug')
      expect(peer?.viewer?.following).toBeTruthy()
      expect(me?.viewer?.following).toBeFalsy()
    })
  })

  describe('profiles as records', () => {
    it('reads the profile record back at the well-known rkey', async () => {
      const {data} = setup()
      const record = await data.getRecord(
        {
          repo: didForUser(ME),
          collection: 'app.bsky.actor.profile',
          rkey: 'self',
        },
        TOKEN,
      )
      expect(record.uri).toBe(
        `at://${didForUser(ME)}/app.bsky.actor.profile/self`,
      )
      expect(record.cid).toBeTruthy()
      expect((record.value as Row).displayName).toBe('Me')
    })

    it('refuses collections it cannot read as records', async () => {
      const {data} = setup()
      await expect(
        data.getRecord(
          {repo: didForUser(ME), collection: 'app.bsky.feed.post', rkey: 'x'},
          TOKEN,
        ),
      ).rejects.toThrow('NotFound')
    })

    it('writes display name and bio through putRecord', async () => {
      const {data, state} = setup()
      await data.putRecord(
        {
          repo: didForUser(ME),
          collection: 'app.bsky.actor.profile',
          rkey: 'self',
          record: {
            $type: 'app.bsky.actor.profile',
            displayName: 'Mine',
            description: 'S.6 at Naalya',
          },
        },
        TOKEN,
      )
      const row = state.profiles.find(r => r.id === ME)
      expect(row?.display_name).toBe('Mine')
      expect(row?.description).toBe('S.6 at Naalya')
    })

    it('resolves an uploaded avatar blob to a stored path', async () => {
      const {data, state} = setup({
        blobs: [
          {
            path: PNG_PATH,
            owner_id: ME,
            content_type: 'image/png',
            size: PNG_BYTES.length,
            bytes: HEX_PNG,
          },
        ],
      })
      const uploaded = await data.uploadBlob(TOKEN, {
        body: PNG_BYTES.buffer,
        type: 'image/png',
      })
      const blob = uploaded.data.blob
      // A real CIDv1 link, not a `urn:sha256:` string.
      expect(blobRefDigest(blob)).toBe(PNG_DIGEST)

      await data.putRecord(
        {
          repo: didForUser(ME),
          collection: 'app.bsky.actor.profile',
          rkey: 'self',
          record: {
            $type: 'app.bsky.actor.profile',
            displayName: 'Me',
            avatar: blob,
          },
        },
        TOKEN,
      )
      expect(state.profiles.find(r => r.id === ME)?.avatar_path).toBe(PNG_PATH)
    })

    it('refuses to write into someone else’s repository', async () => {
      const {data} = setup()
      await expect(
        data.putRecord(
          {
            repo: didForUser(PEER),
            collection: 'app.bsky.actor.profile',
            rkey: 'self',
            record: {$type: 'app.bsky.actor.profile', displayName: 'Nope'},
          },
          TOKEN,
        ),
      ).rejects.toThrow('Cannot write to another repository')
    })

    it('rejects an avatar that is not this user’s upload', async () => {
      const {data} = setup()
      await expect(
        data.putRecord(
          {
            repo: didForUser(ME),
            collection: 'app.bsky.actor.profile',
            rkey: 'self',
            record: {
              $type: 'app.bsky.actor.profile',
              avatar: {
                $type: 'blob',
                ref: {
                  $link:
                    'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq',
                },
              },
            },
          },
          TOKEN,
        ),
      ).rejects.toThrow('Avatar upload not found')
    })

    it('reports a stored avatar on the profile view', async () => {
      const {data} = setup({
        profiles: [{...ME_ROW, avatar_path: PNG_PATH}, PEER_ROW, OTHER_ROW],
        blobs: [
          {
            path: PNG_PATH,
            owner_id: ME,
            content_type: 'image/png',
            size: PNG_BYTES.length,
            bytes: HEX_PNG,
          },
        ],
      })
      const {profiles} = await data.getProfiles(
        {actors: [didForUser(ME)]},
        TOKEN,
      )
      expect(profiles[0].avatar).toBe(`data:image/png;base64,${PNG_BASE64}`)
    })
  })

  describe('image posts', () => {
    it('stores the image embed and renders it back as a view', async () => {
      const {data, state} = setup({
        blobs: [
          {
            path: PNG_PATH,
            owner_id: ME,
            content_type: 'image/png',
            size: PNG_BYTES.length,
            bytes: HEX_PNG,
          },
        ],
      })
      const uploaded = await data.uploadBlob(TOKEN, {
        body: PNG_BYTES.buffer,
        type: 'image/png',
      })
      const created = await data.createRecord(
        {
          collection: 'app.bsky.feed.post',
          record: {
            $type: 'app.bsky.feed.post',
            text: 'Look at this',
            createdAt: '2026-12-07T10:00:00Z',
            embed: {
              $type: 'app.bsky.embed.images',
              images: [{image: uploaded.data.blob, alt: 'A pixel'}],
            },
          },
        },
        TOKEN,
      )

      const stored = state.posts.find(
        p => p.id === created.uri.split('/').pop(),
      )
      expect((stored?.record.embed as Row).$type).toBe('app.bsky.embed.images')

      const {posts} = await data.getPosts({uris: [created.uri]}, TOKEN)
      const embed = posts[0].embed as app.bsky.embed.images.View
      expect(embed.$type).toBe('app.bsky.embed.images#view')
      expect(embed.images[0].thumb).toBe(`data:image/png;base64,${PNG_BASE64}`)
      expect(embed.images[0].alt).toBe('A pixel')
    })

    it('drops an embed whose blobs are gone instead of rendering a broken image', async () => {
      const {create} = await import('multiformats/hashes/digest')
      const {CID} = await import('multiformats/cid')
      const missingCid = CID.createV1(
        0x55,
        create(0x12, new Uint8Array(32).fill(7)),
      ).toString()
      const {data} = setup()
      const created = await data.createRecord(
        {
          collection: 'app.bsky.feed.post',
          record: {
            $type: 'app.bsky.feed.post',
            text: 'No bytes',
            createdAt: '2026-12-07T10:00:00Z',
            embed: {
              $type: 'app.bsky.embed.images',
              images: [
                {
                  image: {
                    $type: 'blob',
                    ref: {$link: missingCid},
                  },
                  alt: '',
                },
              ],
            },
          },
        },
        TOKEN,
      )
      const {posts} = await data.getPosts({uris: [created.uri]}, TOKEN)
      expect(posts[0].embed).toBeUndefined()
    })
  })

  describe('follows', () => {
    it('lists who an actor follows and who follows them', async () => {
      const {data} = setup({
        follows: [
          {
            follower_id: ME,
            followed_id: PEER,
            created_at: '2026-12-02T00:00:00Z',
          },
          {
            follower_id: PEER,
            followed_id: ME,
            created_at: '2026-12-03T00:00:00Z',
          },
        ],
      })
      const following = await data.getFollows({actor: didForUser(ME)}, TOKEN)
      expect(following.follows.map(p => p.handle)).toEqual(['grace.naalya.ug'])
      expect(following.subject.handle).toBe('me.naalya.ug')

      const followers = await data.getFollowers({actor: didForUser(ME)}, TOKEN)
      expect(followers.followers.map(p => p.handle)).toEqual([
        'grace.naalya.ug',
      ])
    })

    it('404s for an actor outside the network', async () => {
      const {data} = setup()
      await expect(
        data.getFollows({actor: 'did:plc:nothere'}, TOKEN),
      ).rejects.toThrow('NotFound')
    })
  })

  describe('likes and reposts lists', () => {
    const POST_URI = `at://${didForUser(ME)}/app.bsky.feed.post/post-1`
    const POST_ROW: Row = {
      id: 'post-1',
      author_id: ME,
      body: 'Hello',
      text: 'Hello',
      record: null,
      feed_topic: 'general',
      root_id: null,
      reply_to_id: null,
      quote_id: null,
      like_count: 1,
      repost_count: 1,
      reply_count: 0,
      created_at: '2026-12-07T10:00:00Z',
    }

    it('returns the actors behind a like count', async () => {
      const {data} = setup({
        posts: [POST_ROW],
        likes: [
          {
            actor_id: PEER,
            post_id: 'post-1',
            created_at: '2026-12-07T11:00:00Z',
          },
        ],
      })
      const likes = await data.getLikes({uri: POST_URI}, TOKEN)
      expect(likes.likes.map(like => like.actor.handle)).toEqual([
        'grace.naalya.ug',
      ])
      expect(likes.uri).toBe(POST_URI)
    })

    it('returns the actors behind a repost count', async () => {
      const {data} = setup({
        posts: [POST_ROW],
        reposts: [
          {
            actor_id: PEER,
            post_id: 'post-1',
            created_at: '2026-12-07T11:00:00Z',
          },
        ],
      })
      const reposts = await data.getRepostedBy({uri: POST_URI}, TOKEN)
      expect(reposts.repostedBy.map(actor => actor.handle)).toEqual([
        'grace.naalya.ug',
      ])
    })
  })

  describe('blob helpers', () => {
    it('decodes PostgREST bytea (hex) to base64 without Buffer', () => {
      expect(byteaToBase64('\\x89504e47')).toBe('iVBORw==')
      expect(byteaToBase64('89504e47')).toBe('iVBORw==')
      expect(byteaToBase64(HEX_PNG)).toBe(PNG_BASE64)
      expect(byteaToBase64('')).toBe('')
    })

    it('reads the digest out of every blob ref form', () => {
      const cid = `bafkrei${'a'.repeat(50)}`
      expect(blobRefDigest({$link: cid})).toBe(null)
      expect(blobRefDigest({ref: {$link: `urn:sha256:${LONG_DIGEST}`}})).toBe(
        LONG_DIGEST,
      )
      expect(blobRefDigest({$link: `urn:sha256:${LONG_DIGEST}`})).toBe(
        LONG_DIGEST,
      )
      expect(blobRefDigest(null)).toBe(null)
      expect(blobRefDigest({})).toBe(null)
    })

    it('parses the digest out of a stored path', () => {
      expect(digestFromBlobPath(`${ME}/${LONG_DIGEST}.png`)).toBe(LONG_DIGEST)
      expect(digestFromBlobPath('not/a/path')).toBe(null)
    })
  })
})
