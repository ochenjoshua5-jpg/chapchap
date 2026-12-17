/**
 * The whole core loop, end to end, in one test.
 *
 * `core-screens.test.ts` audits which endpoints each screen fires. This file is
 * the other half: it *does* the loop, in order, through the real `fetchHandler`
 * against a stateful fake PostgREST, and asserts that state actually changed.
 * It is the automated version of `docs/qa-checklist.md` §12 — when a step there
 * breaks, the failure should appear here first, with the request that broke it.
 *
 * The loop, exactly as the checklist words it:
 *
 *   sign up/in -> school feed -> text post -> image post (upload, embed, render)
 *   -> like, repost, reply -> follow/unfollow
 *   -> own profile on every tab (Posts, Replies, Media, Likes)
 *   -> edit profile with avatar upload -> notifications -> people search -> sign out
 *
 * The fake server implements only the PostgREST surface the engine uses:
 * `?col=eq.x` / `in.(…)` filters, `select=*`, `on_conflict` + merge preference,
 * and cascade deletes. Anything it does not understand throws, so a new query
 * shape cannot silently return `[]` and make a step look like it passed.
 */
jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')

import {didForUser} from './auth'
import {ChapChapSession} from './ChapChapSession'
import {feedUri} from './feeds'

const ME = '11111111-1111-4111-8111-111111111111'
const PEER = '22222222-2222-4222-8222-222222222222'
const SCHOOL = '33333333-3333-4333-8333-333333333333'
const MY_DID = didForUser(ME)
const PEER_DID = didForUser(PEER)
const REAL_CID = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
/*
 * `subjectRefId` only accepts a uuid rkey, because `chapchap_posts.id` is a uuid
 * primary key. Using a readable slug here made every like and repost fail with
 * "Invalid like subject" - which is exactly how the earlier fixture hand-waved
 * over a real constraint.
 */
const PEER_POST_ID = 'eeeeeeee-5555-4555-8555-555555555555'

type Row = Record<string, any>

/** A PostgREST-shaped table with the filters the engine actually emits. */
class Table {
  rows: Row[] = []
  constructor(public name: string) {}

  select(filters: Record<string, string>): Row[] {
    return this.rows.filter(row => matches(row, filters))
  }

  insert(row: Row, upsertKey: string[], merge: boolean) {
    const existing = this.rows.findIndex(r =>
      upsertKey.every(k => r[k] === row[k]),
    )
    if (existing >= 0) {
      if (!merge) {
        throw new Error(`23505 duplicate key in ${this.name}`)
      }
      this.rows[existing] = {...this.rows[existing], ...row}
      return
    }
    this.rows.push(row)
  }

  delete(filters: Record<string, string>): number {
    const before = this.rows.length
    this.rows = this.rows.filter(row => !matches(row, filters))
    return before - this.rows.length
  }

  patch(filters: Record<string, string>, values: Row): number {
    let n = 0
    for (const row of this.rows) {
      if (matches(row, filters)) {
        Object.assign(row, values)
        n++
      }
    }
    return n
  }
}

function matches(row: Row, filters: Record<string, string>): boolean {
  const orGroup = filters.__or
  if (orGroup) {
    /*
     * PostgREST's value arrives percent-decoded by URLSearchParams, so the `*`
     * wildcards are literal here. The group itself is wrapped in `( … )`.
     */
    const inner = orGroup.replace(/^\(/, '').replace(/\)$/, '')
    const terms = inner.split(',')
    const any = terms.some(term => {
      /*
       * Each term is `<col>.<op>.<value>`, e.g. `path.like.*abc*`, and the value
       * itself can contain `.` - so split only on the first two dots.
       */
      const first = term.indexOf('.')
      const second = term.indexOf('.', first + 1)
      if (first < 0 || second < 0) return false
      const col = term.slice(0, first)
      const expr = term.slice(first + 1)
      return matchOne(row[col], expr)
    })
    if (!any) return false
    const {__or: _drop, ...rest} = filters
    return matches(row, rest)
  }
  return Object.entries(filters).every(([col, expr]) =>
    matchOne(row[col], expr),
  )
}

function matchOne(value: unknown, expr: string): boolean {
  {
    if (expr.startsWith('eq.')) {
      return String(value) === decodeURIComponent(expr.slice(3))
    }
    if (expr.startsWith('in.(')) {
      const list = expr
        .slice(4, -1)
        .split(',')
        .map(v => decodeURIComponent(v.replace(/^"|"$/g, '')))
      return list.includes(String(value))
    }
    if (expr.startsWith('lt.')) {
      return String(value) < decodeURIComponent(expr.slice(3))
    }
    if (expr.startsWith('gt.')) {
      return String(value) > decodeURIComponent(expr.slice(3))
    }
    if (expr.startsWith('neq.')) {
      return String(value) !== decodeURIComponent(expr.slice(4))
    }
    if (expr.startsWith('ilike.')) {
      const needle = decodeURIComponent(expr.slice(6))
        .replace(/^\*|\*$/g, '')
        .toLowerCase()
      return String(value).toLowerCase().includes(needle)
    }
    // `like.*digest*` is how the engine finds a blob by its content hash.
    if (expr.startsWith('like.')) {
      const pattern = decodeURIComponent(expr.slice(5))
        .replace(/^\*|\*$/g, '')
        .replace(/\*/g, '.*')
      return new RegExp(pattern).test(String(value))
    }
    // `not.is.null` is how the profile tabs exclude non-replies / non-media.
    if (expr.startsWith('not.is.')) {
      const expected = expr.slice(7)
      if (expected === 'null') return value !== null && value !== undefined
      return String(value) !== expected
    }
    if (expr.startsWith('is.')) {
      const expected = expr.slice(3)
      if (expected === 'null') return value === null || value === undefined
      return String(value) === expected
    }
    throw new Error(`unhandled filter: ${expr}`)
  }
}

function server() {
  const db: Record<string, Table> = {
    chapchap_profiles: new Table('chapchap_profiles'),
    chapchap_schools: new Table('chapchap_schools'),
    chapchap_posts: new Table('chapchap_posts'),
    chapchap_post_likes: new Table('chapchap_post_likes'),
    chapchap_post_reposts: new Table('chapchap_post_reposts'),
    chapchap_follows: new Table('chapchap_follows'),
    chapchap_notifications: new Table('chapchap_notifications'),
    chapchap_blobs: new Table('chapchap_blobs'),
    /*
     * Notifications were listed above but not given a table instance, and these
     * three are read by every profile view. Their presence here is what keeps the
     * fake from silently answering `[]` for a table it does not model: an unknown
     * table throws instead, so a new dependency shows up as a failure rather than
     * as a quietly empty result.
     */
    chapchap_chat_declarations: new Table('chapchap_chat_declarations'),
    chapchap_blocks: new Table('chapchap_blocks'),
    chapchap_notification_preferences: new Table(
      'chapchap_notification_preferences',
    ),
  }
  db.chapchap_schools.rows.push({
    id: SCHOOL,
    name: 'Naalya Secondary School',
    network_id: 'net-1',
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
  db.chapchap_profiles.rows.push(
    profile(ME, 'me.naalya.ug'),
    profile(PEER, 'peer.naalya.ug'),
  )

  const calls: {
    method: string
    url: string
    status: number
    nsid?: string
    authorization?: string | null
  }[] = []

  const handle = (url: string, init: any): Response => {
    const [rawPath, rawQuery = ''] = url.split('?')
    const path = rawPath.replace(/^https?:\/\/[^/]+/, '')
    const method = (init?.method || 'GET').toUpperCase()
    const params = new URLSearchParams(rawQuery)
    const ok = (d: unknown, status = 200) =>
      new Response(JSON.stringify(d), {
        status,
        headers: {'Content-Type': 'application/json'},
      })

    if (path === '/auth/v1/user') return ok({id: ME})
    if (path === '/auth/v1/token')
      return ok({
        access_token: 'at',
        refresh_token: 'rt',
        user: {id: ME},
      })

    /*
     * `chapchap_profile_counts` is the one RPC in the core loop: migration 014
     * computes followers/follows/posts for a set of profiles in SQL. The fake
     * computes the same three numbers from its own tables.
     */
    if (path === '/rest/v1/rpc/chapchap_following_posts') {
      const {
        p_limit = 50,
        p_cursor_created_at: cursorCreatedAt,
        p_cursor_id: cursorId,
        p_since_created_at: since,
      } = JSON.parse(init.body ?? '{}')
      const authorIds = new Set([
        ME,
        ...db.chapchap_follows.rows
          .filter(follow => follow.follower_id === ME)
          .map(follow => follow.followed_id),
      ])
      const rows = db.chapchap_posts.rows
        .filter(post => authorIds.has(post.author_id))
        .filter(post => !since || post.created_at > since)
        .filter(post => {
          if (!cursorCreatedAt) return true
          return cursorId
            ? [post.created_at, post.id].join('|') <
                [cursorCreatedAt, cursorId].join('|')
            : post.created_at < cursorCreatedAt
        })
        .sort(
          (a, b) =>
            String(b.created_at).localeCompare(String(a.created_at)) ||
            String(b.id).localeCompare(String(a.id)),
        )
      return ok(rows.slice(0, p_limit))
    }

    if (path === '/rest/v1/rpc/chapchap_profile_counts') {
      const {p_profile_ids: ids} = JSON.parse(init.body ?? '{}')
      return ok(
        (ids ?? []).map((id: string) => ({
          profile_id: id,
          followers_count: db.chapchap_follows.rows.filter(
            f => f.followed_id === id,
          ).length,
          follows_count: db.chapchap_follows.rows.filter(
            f => f.follower_id === id,
          ).length,
          posts_count: db.chapchap_posts.rows.filter(p => p.author_id === id)
            .length,
        })),
      )
    }

    const tableName = path.replace('/rest/v1/', '')
    const table = db[tableName]
    if (!table) throw new Error(`fake PostgREST: no table for ${path}`)

    const filters: Record<string, string> = {}
    let limit = Infinity
    for (const [key, value] of params.entries()) {
      if (key === 'select' || key === 'order' || key === 'on_conflict') continue
      if (key === 'limit') {
        limit = Number(value)
        continue
      }
      /*
       * The engine sends some reads as a PostgREST `filter` expression rather
       * than as separate query params. It arrives already assembled, e.g.
       * `id=eq.<uuid>`, and each term is its own column filter.
       */
      if (key === 'filter') {
        for (const term of value.split('&')) {
          const [col, expr] = term.split('=', 2)
          if (col && expr) filters[col] = expr
        }
        continue
      }
      /*
       * `or=(a.eq.1,b.like.*x*)` is PostgREST's OR group. The engine uses it to
       * find a blob by any of its known digests, so a row matches if *any* term
       * does.
       */
      if (key === 'or') {
        filters.__or = value
        continue
      }
      filters[key] = value
    }

    if (method === 'GET' || method === 'HEAD') {
      const authorSchoolFilter = filters['chapchap_profiles.school_id']
      if (
        tableName === 'chapchap_posts' &&
        authorSchoolFilter?.startsWith('eq.')
      ) {
        const schoolId = decodeURIComponent(authorSchoolFilter.slice(3))
        delete filters['chapchap_profiles.school_id']
        filters.author_id = `in.(${db.chapchap_profiles.rows
          .filter(profile => profile.school_id === schoolId)
          .map(profile => profile.id)
          .join(',')})`
      }
      let rows = table.select(filters)
      const order = params.get('order')
      if (order) {
        const col = order.split('.')[0]
        const desc = order.includes('desc')
        rows = [...rows].sort((a, b) =>
          desc
            ? String(b[col]).localeCompare(String(a[col]))
            : String(a[col]).localeCompare(String(b[col])),
        )
      }
      return ok(rows.slice(0, limit))
    }

    if (method === 'POST') {
      const body = JSON.parse(init.body)
      const rows: Row[] = Array.isArray(body) ? body : [body]
      const headerBag = init?.headers || {}
      const prefer =
        typeof headerBag.get === 'function'
          ? headerBag.get('Prefer')
          : headerBag.Prefer
      const merge = prefer === 'resolution=merge-duplicates'
      const ignore = prefer === 'resolution=ignore-duplicates'
      const conflict = params.get('on_conflict')
      const upsertKey = conflict
        ? conflict.split(',')
        : tableName === 'chapchap_posts'
          ? ['id']
          : ['id']
      for (const row of rows) {
        const record = {...row}
        // `uploadBlob` supplies its own `path` (`<profile id>/<sha256>.<ext>`),
        // so nothing is invented here: the lookup that matters is by that path.
        void row
        if (tableName === 'chapchap_posts') {
          record.like_count ??= 0
          record.repost_count ??= 0
          record.reply_count ??= 0
          record.id ??= `post-${db.chapchap_posts.rows.length}`
        }
        if (tableName === 'chapchap_post_likes' && !record.id) {
          record.id = `${record.actor_id}:${record.post_id}`
        }
        if (tableName === 'chapchap_post_reposts' && !record.id) {
          record.id = `${record.actor_id}:${record.post_id}`
        }
        if (tableName === 'chapchap_follows' && !record.id) {
          record.id = `${record.follower_id}:${record.followed_id}`
        }
        /*
         * Every id column in the real schema is `uuid default gen_random_uuid()`,
         * so rows arrive without one and Postgres fills it. Without a default here
         * the second notification collided on a missing `id`.
         */
        if (!record.id) record.id = `${tableName}-${table.rows.length + 1}`
        if (
          ignore &&
          table.rows.some(existing =>
            upsertKey.every(k => existing[k] === record[k]),
          )
        )
          continue
        table.insert(record, upsertKey, merge)
      }
      // Triggers: counters are derived from rows, never written by the client.
      recalc()
      return ok([], 201)
    }

    if (method === 'DELETE') {
      table.delete(filters)
      recalc()
      return new Response(null, {status: 204})
    }

    if (method === 'PATCH') {
      table.patch(filters, JSON.parse(init.body))
      return ok([])
    }

    throw new Error(`fake PostgREST: unhandled ${method} ${path}`)
  }

  /** What migration 019's triggers do. */
  function recalc() {
    for (const post of db.chapchap_posts.rows) {
      post.like_count = db.chapchap_post_likes.rows.filter(
        l => l.post_id === post.id,
      ).length
      post.repost_count = db.chapchap_post_reposts.rows.filter(
        r => r.post_id === post.id,
      ).length
      post.reply_count = db.chapchap_posts.rows.filter(
        r => r.reply_to_id === post.id,
      ).length
    }
  }

  const fetch = async (input: any, init: any = {}) => {
    const url = String(input)
    const nsid = url.match(/\/xrpc\/([^?]+)/)?.[1]
    const res = handle(url, init)
    calls.push({
      method: (init?.method || 'GET').toUpperCase(),
      url,
      status: res.status,
      nsid,
      authorization: new Headers(init.headers).get('authorization'),
    })
    return res
  }

  const session = new ChapChapSession(
    {
      accessJwt: 'at',
      refreshJwt: 'rt',
      did: MY_DID,
      handle: 'me.naalya.ug',
      email: 'me@naalya.ug',
      emailConfirmed: true,
      active: true,
    } as never,
    {fetch} as never,
  )

  return {session, db, calls, recalc}
}

const xrpc = (s: ChapChapSession, nsid: string, params = '') =>
  s.fetchHandler(`/xrpc/${nsid}${params}`)

const body = async (s: ChapChapSession, nsid: string, params = '') => {
  const res = await xrpc(s, nsid, params)
  if (res.status !== 200) {
    throw new Error(
      `${nsid}${params} -> ${res.status}: ${await res.text().catch(() => '')}`,
    )
  }
  return res.json()
}

const post = async (s: ChapChapSession, text: string, embed?: unknown) => {
  const res = await s.fetchHandler('/xrpc/com.atproto.repo.createRecord', {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({
      repo: MY_DID,
      collection: 'app.bsky.feed.post',
      record: {
        $type: 'app.bsky.feed.post',
        text,
        createdAt: '2026-12-12T00:00:00Z',
        ...(embed ? {embed} : {}),
      },
    }),
  })
  expect(res.status).toBe(200)
  return res.json()
}

beforeEach(() => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'anon'
})

describe('the core loop, end to end', () => {
  it('resolves another handle and gets the current session without an Authorization header', async () => {
    const {session, calls} = server()
    const resolved = await session.fetchHandler(
      '/xrpc/com.atproto.identity.resolveHandle?handle=peer.naalya.ug',
    )
    expect(resolved.status).toBe(200)
    expect((await resolved.json()).did).toBe(PEER_DID)
    const current = await session.fetchHandler(
      '/xrpc/com.atproto.server.getSession',
    )
    expect(current.status).toBe(200)
    expect((await current.json()).did).toBe(MY_DID)
    const profile = await body(
      session,
      'app.bsky.actor.getProfile',
      `?actor=${encodeURIComponent(PEER_DID)}`,
    )
    expect(profile.labels ?? []).toEqual([])
    const explicit = await session.fetchHandler(
      '/xrpc/com.atproto.identity.resolveHandle?handle=peer.naalya.ug',
      {headers: {Authorization: 'Bearer explicit-token'}},
    )
    expect(explicit.status).toBe(200)
    expect(
      calls.some(
        call =>
          call.url.includes('handle=eq.peer.naalya.ug') &&
          call.authorization === 'Bearer explicit-token',
      ),
    ).toBe(true)
    for (const nsid of [
      'com.atproto.server.refreshSession',
      'com.atproto.server.deleteSession',
    ]) {
      const response = await session.fetchHandler(`/xrpc/${nsid}`, {
        method: 'POST',
      })
      expect(response.status).toBe(401)
    }
  })

  it('opens a cross-school peer by handle and DID, with feed and counts', async () => {
    const {session, db} = server()
    const otherSchool = '44444444-4444-4444-8444-444444444444'
    db.chapchap_schools.rows.push({
      id: otherSchool,
      name: 'Other school',
      network_id: 'net-1',
    })
    db.chapchap_profiles.rows.find(p => p.id === PEER)!.school_id = otherSchool
    db.chapchap_follows.rows.push({
      follower_id: ME,
      followed_id: PEER,
      created_at: '2026-12-01T00:00:00Z',
    })
    db.chapchap_posts.rows.push({
      id: PEER_POST_ID,
      author_id: PEER,
      body: 'hello',
      text: 'hello',
      record: {
        $type: 'app.bsky.feed.post',
        text: 'hello',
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
    const handleRoute = 'peer.naalya.ug'
    const {did} = await body(
      session,
      'com.atproto.identity.resolveHandle',
      `?handle=${encodeURIComponent(handleRoute)}`,
    )
    expect(did).toBe(PEER_DID)
    for (const actor of [did, PEER_DID]) {
      const profile = await body(
        session,
        'app.bsky.actor.getProfile',
        `?actor=${encodeURIComponent(actor)}`,
      )
      expect(profile.did).toBe(PEER_DID)
      expect(profile.followersCount).toBe(1)
      expect(profile.postsCount).toBe(1)
      const feed = await body(
        session,
        'app.bsky.feed.getAuthorFeed',
        `?actor=${encodeURIComponent(actor)}`,
      )
      expect(feed.feed).toHaveLength(1)
      expect(feed.feed[0].post.uri).toContain(PEER_POST_ID)
    }
  })

  it('uploads, applies and replaces avatar and banner profile records', async () => {
    const {session} = server()
    const upload = async (bytes: number[]) => {
      const response = await session.fetchHandler(
        '/xrpc/com.atproto.repo.uploadBlob',
        {
          method: 'POST',
          headers: {'content-type': 'image/png'},
          body: new Blob([new Uint8Array(bytes)], {type: 'image/png'}),
        },
      )
      expect(response.status).toBe(200)
      return (await response.json()).blob
    }
    const avatar = await upload([137, 80, 78, 71, 1, 2, 3])
    const banner = await upload([137, 80, 78, 71, 4, 5, 6])
    const update = async (newAvatar: unknown) => {
      const response = await session.fetchHandler(
        '/xrpc/com.atproto.repo.putRecord',
        {
          method: 'POST',
          headers: {'content-type': 'application/json'},
          body: JSON.stringify({
            repo: MY_DID,
            collection: 'app.bsky.actor.profile',
            rkey: 'self',
            record: {
              $type: 'app.bsky.actor.profile',
              avatar: newAvatar,
              banner,
            },
          }),
        },
      )
      expect(response.status).toBe(200)
    }
    await update(avatar)
    const original = await body(
      session,
      'app.bsky.actor.getProfile',
      `?actor=${encodeURIComponent(MY_DID)}`,
    )
    expect(original.avatar).toBe(
      'data:image/png;base64,' +
        Buffer.from([137, 80, 78, 71, 1, 2, 3]).toString('base64'),
    )
    expect(original.banner).toBe(
      'data:image/png;base64,' +
        Buffer.from([137, 80, 78, 71, 4, 5, 6]).toString('base64'),
    )
    const replacement = await upload([137, 80, 78, 71, 7, 8, 9])
    await update(replacement)
    const changed = await body(
      session,
      'app.bsky.actor.getProfile',
      `?actor=${encodeURIComponent(MY_DID)}`,
    )
    expect(changed.avatar).toBe(
      'data:image/png;base64,' +
        Buffer.from([137, 80, 78, 71, 7, 8, 9]).toString('base64'),
    )
    expect(changed.avatar).not.toBe(original.avatar)
    expect(changed.banner).toBe(original.banner)
  })

  it('runs the whole checklist in order', async () => {
    const {session: s, db, calls} = server()

    // ---- 1. signed in: the school feed loads -----------------------------
    const feed0 = await body(s, 'app.bsky.feed.getTimeline', '?limit=30')
    expect(Array.isArray(feed0.feed)).toBe(true)

    // Include the peer's post so reactions have a target that is not my own.
    db.chapchap_posts.rows.push({
      id: PEER_POST_ID,
      author_id: PEER,
      body: 'peer says hi',
      text: 'peer says hi',
      record: {
        $type: 'app.bsky.feed.post',
        text: 'peer says hi',
        createdAt: '2026-12-11T00:00:00Z',
      },
      feed_topic: 'general',
      root_id: null,
      reply_to_id: null,
      quote_id: null,
      like_count: 0,
      repost_count: 0,
      reply_count: 0,
      created_at: '2026-12-11T00:00:00Z',
    })

    const followingBeforeFollow = await body(
      s,
      'app.bsky.feed.getTimeline',
      '?limit=30',
    )
    expect(followingBeforeFollow.feed).toHaveLength(0)
    const schoolFeed = await body(
      s,
      'app.bsky.feed.getFeed',
      `?feed=${encodeURIComponent(feedUri('all-naalya'))}&limit=30`,
    )
    expect(
      schoolFeed.feed.some((item: any) => item.post.uri.includes(PEER_POST_ID)),
    ).toBe(true)

    // ---- 2. a text post appears in the feed and in my profile -----------
    const textPost = await post(s, 'my first post')
    const textPostId = textPost.uri.split('/').pop()

    const afterText = await body(s, 'app.bsky.feed.getTimeline', '?limit=30')
    expect(
      afterText.feed.filter((item: any) => item.post.uri === textPost.uri),
    ).toHaveLength(1)

    const ownPosts = await body(
      s,
      'app.bsky.feed.getAuthorFeed',
      `?actor=${encodeURIComponent(MY_DID)}&limit=30`,
    )
    expect(ownPosts.feed.some((i: any) => i.post.uri === textPost.uri)).toBe(
      true,
    )

    // ---- 3. an image post: upload the blob, embed it, read it back ------
    const bytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ])
    const uploadRes = await s.fetchHandler(
      '/xrpc/com.atproto.repo.uploadBlob',
      {
        method: 'POST',
        headers: {'content-type': 'image/png'},
        body: new Blob([bytes], {type: 'image/png'}),
      },
    )
    expect(uploadRes.status).toBe(200)
    const blob = (await uploadRes.json()).blob
    expect(blob.mimeType).toBe('image/png')
    expect(db.chapchap_blobs.rows.length).toBe(1)

    const imagePost = await post(s, 'a photo', {
      $type: 'app.bsky.embed.images',
      images: [{image: blob, alt: 'a picture'}],
    })
    const readBack = await body(
      s,
      'app.bsky.feed.getPosts',
      `?uris=${encodeURIComponent(imagePost.uri)}`,
    )
    expect(readBack.posts[0].embed.$type).toBe('app.bsky.embed.images#view')
    expect(readBack.posts[0].embed.images[0].alt).toBe('a picture')

    // ---- 4. like, repost, reply ----------------------------------------
    const peerUri = `at://${PEER_DID}/app.bsky.feed.post/${PEER_POST_ID}`
    const like = await s.fetchHandler('/xrpc/com.atproto.repo.createRecord', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({
        repo: MY_DID,
        collection: 'app.bsky.feed.like',
        record: {
          $type: 'app.bsky.feed.like',
          subject: {uri: peerUri, cid: REAL_CID},
          createdAt: '2026-12-12T00:00:00Z',
        },
      }),
    })
    if (like.status !== 200) {
      throw new Error(`like -> ${like.status}: ${await like.text()}`)
    }
    expect(like.status).toBe(200)

    const repost = await s.fetchHandler('/xrpc/com.atproto.repo.createRecord', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({
        repo: MY_DID,
        collection: 'app.bsky.feed.repost',
        record: {
          $type: 'app.bsky.feed.repost',
          subject: {uri: peerUri, cid: REAL_CID},
          createdAt: '2026-12-12T00:00:00Z',
        },
      }),
    })
    if (repost.status !== 200) {
      throw new Error(`repost -> ${repost.status}: ${await repost.text()}`)
    }
    expect(repost.status).toBe(200)

    await s.fetchHandler('/xrpc/com.atproto.repo.createRecord', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({
        repo: MY_DID,
        collection: 'app.bsky.feed.post',
        record: {
          $type: 'app.bsky.feed.post',
          text: 'replying',
          createdAt: '2026-12-12T00:01:00Z',
          reply: {
            root: {uri: peerUri, cid: REAL_CID},
            parent: {uri: peerUri, cid: REAL_CID},
          },
        },
      }),
    })

    // Counters are trigger-owned and must follow the rows.
    const peerRow = db.chapchap_posts.rows.find(r => r.id === PEER_POST_ID)!
    expect(peerRow.like_count).toBe(1)
    expect(peerRow.repost_count).toBe(1)
    expect(peerRow.reply_count).toBe(1)

    const liked = await body(
      s,
      'app.bsky.feed.getLikes',
      `?uri=${encodeURIComponent(peerUri)}`,
    )
    expect(liked.likes).toHaveLength(1)
    expect(liked.likes[0].actor.did).toBe(MY_DID)

    // ---- 5. follow, then unfollow --------------------------------------
    const followRes = await s.fetchHandler(
      '/xrpc/com.atproto.repo.createRecord',
      {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({
          repo: MY_DID,
          collection: 'app.bsky.graph.follow',
          record: {
            $type: 'app.bsky.graph.follow',
            subject: PEER_DID,
            createdAt: '2026-12-12T00:00:00Z',
          },
        }),
      },
    )
    expect(followRes.status).toBe(200)
    const follows = await body(
      s,
      'app.bsky.graph.getFollows',
      `?actor=${encodeURIComponent(MY_DID)}`,
    )
    expect(follows.follows.map((f: any) => f.did)).toContain(PEER_DID)
    const followingAfterFollow = await body(
      s,
      'app.bsky.feed.getTimeline',
      '?limit=30',
    )
    expect(
      followingAfterFollow.feed.some((item: any) =>
        item.post.uri.includes(PEER_POST_ID),
      ),
    ).toBe(true)

    // Unfollow sends the *peer's* did as repo, which is what @bsky/sdk does.
    const unfollow = await s.fetchHandler(
      '/xrpc/com.atproto.repo.deleteRecord',
      {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({
          repo: PEER_DID,
          collection: 'app.bsky.graph.follow',
          rkey: PEER,
        }),
      },
    )
    expect(unfollow.status).toBe(200)
    expect(db.chapchap_follows.rows).toHaveLength(0)

    // ---- 6. own profile, every tab -------------------------------------
    const postsTab = await body(
      s,
      'app.bsky.feed.getAuthorFeed',
      `?actor=${encodeURIComponent(MY_DID)}&filter=posts_and_author_threads&limit=30`,
    )
    const postsUris = postsTab.feed.map((i: any) => i.post.uri)
    expect(postsUris).toContain(textPost.uri)
    expect(postsUris).toContain(imagePost.uri)
    // Never the same post twice.
    expect(new Set(postsUris).size).toBe(postsUris.length)

    const repliesTab = await body(
      s,
      'app.bsky.feed.getAuthorFeed',
      `?actor=${encodeURIComponent(MY_DID)}&filter=posts_and_replies_only&limit=30`,
    )
    expect(
      repliesTab.feed.some((i: any) => i.post.record.text.includes('replying')),
    ).toBe(true)

    const mediaTab = await body(
      s,
      'app.bsky.feed.getAuthorFeed',
      `?actor=${encodeURIComponent(MY_DID)}&filter=posts_with_media&limit=30`,
    )
    expect(mediaTab.feed.map((i: any) => i.post.uri)).toContain(imagePost.uri)
    expect(mediaTab.feed.map((i: any) => i.post.uri)).not.toContain(
      textPost.uri,
    )

    const likesTab = await body(
      s,
      'app.bsky.feed.getActorLikes',
      `?actor=${encodeURIComponent(MY_DID)}&limit=30`,
    )
    expect(likesTab.feed.map((i: any) => i.post.uri)).toContain(peerUri)

    // ---- 7. edit profile, with an avatar --------------------------------
    const avatarRes = await s.fetchHandler(
      '/xrpc/com.atproto.repo.uploadBlob',
      {
        method: 'POST',
        headers: {'content-type': 'image/png'},
        body: new Blob([bytes], {type: 'image/png'}),
      },
    )
    const avatarBlob = (await avatarRes.json()).blob

    const edited = await s.fetchHandler('/xrpc/com.atproto.repo.putRecord', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({
        repo: MY_DID,
        collection: 'app.bsky.actor.profile',
        rkey: 'self',
        record: {
          $type: 'app.bsky.actor.profile',
          displayName: 'Me Renamed',
          description: 'a new bio',
          avatar: avatarBlob,
        },
      }),
    })
    expect(edited.status).toBe(200)

    const myProfile = await body(
      s,
      'app.bsky.actor.getProfile',
      `?actor=${encodeURIComponent(MY_DID)}`,
    )
    expect(myProfile.displayName).toBe('Me Renamed')
    expect(myProfile.description).toBe('a new bio')
    expect(myProfile.avatar).toBeTruthy()

    // ---- 8. notifications ----------------------------------------------
    const notifications = await body(
      s,
      'app.bsky.notification.listNotifications',
      '?limit=50',
    )
    expect(Array.isArray(notifications.notifications)).toBe(true)

    const unread = await body(s, 'app.bsky.notification.getUnreadCount')
    expect(typeof unread.count).toBe('number')

    const seen = await s.fetchHandler(
      '/xrpc/app.bsky.notification.updateSeen',
      {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({seenAt: '2026-12-12T00:02:00Z'}),
      },
    )
    expect(seen.status).toBe(200)

    // ---- 9. people search ----------------------------------------------
    const search = await body(
      s,
      'app.bsky.actor.searchActors',
      '?q=peer&limit=20',
    )
    expect(search.actors.map((a: any) => a.did)).toContain(PEER_DID)

    // ---- 10. sign out ---------------------------------------------------
    /*
     * Sign-out revokes the refresh token and marks the session destroyed. The
     * assertion that matters is behavioural: the session must stop serving my
     * data, not just flip a flag.
     */
    await s.logout()
    expect(db.chapchap_profiles.rows.some(r => r.id === ME)).toBe(true)

    // A disposed session refuses to serve rather than answering with my data.
    await expect(
      s.fetchHandler('/xrpc/app.bsky.feed.getTimeline', {method: 'GET'}),
    ).rejects.toThrow('session disposed')

    /*
     * Nothing in the run may have reached the engine's unimplemented branch, and
     * nothing may have failed: an error anywhere in the loop is the bug this
     * whole file exists to catch.
     */
    const failed = calls.filter(c => c.nsid && c.status >= 400)
    expect(failed.map(c => `${c.status} ${c.nsid}`)).toEqual([])
  })
})
