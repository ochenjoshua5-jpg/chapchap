import {TID} from '@atproto/common-web'
import {sha256} from 'js-sha256'
import {CID} from 'multiformats/cid'
import {create as createMultihashDigest} from 'multiformats/hashes/digest'
import * as Hasher from 'multiformats/hashes/hasher'

import {app, chat} from '#/lexicons'
import {logger} from '#/logger'
import {
  type AtUriString,
  type DatetimeString,
  type DidString,
  type HandleString,
  isValidTid,
  toDatetimeString,
} from '@atproto/syntax'

import {
  defaultSavedFeeds,
  getFeedGenerators as engineGetFeedGenerators,
  feedUri,
} from './feeds'
import {didForUser} from './auth'
import {GUEST_HANDLE, GUEST_READ_ONLY_MESSAGE} from './guest'
import {
  defaultAppNotificationPreferences,
  defaultChatNotificationPreferences,
  mergeAppNotificationPreferences,
  mergeChatNotificationPreferences,
} from './notification-preferences'
import {SessionTokenError, userFacingError} from './http'

type ProfileRow = {
  id: string
  school_id: string
  handle: string
  display_name: string
  role: string
  verified: boolean
  created_at: string
  /** Bio, added by migration 013. Empty string when the owner never set one. */
  description?: string | null
  /** Path of the avatar row in `chapchap_blobs` (`<owner uuid>/<sha256>.<ext>`). */
  avatar_path?: string | null
  /** Optional banner path in `chapchap_blobs` (added by migration 014). */
  banner_path?: string | null
}

type PostRow = {
  id: string
  author_id: string
  body: string
  text: string | null
  record: unknown
  feed_topic: string
  root_id: string | null
  reply_to_id: string | null
  quote_id: string | null
  like_count: number
  repost_count: number
  reply_count: number
  created_at: string
}

type ChatDeclarationRow = {
  user_id: string
  allow_incoming: 'all' | 'none' | 'following'
  allow_group_invites: 'all' | 'none' | 'following' | null
}

type ChatConvoRow = {
  id: string
  school_id: string
  member_a: string
  member_b: string
  rev: string | number
  last_message_id: string | null
  created_at: string
  updated_at: string
}

type ChatMemberRow = {
  convo_id: string
  user_id: string
  status: 'request' | 'accepted'
  muted: boolean
  unread_count: number
  last_read_rev: string | number
  last_activity_rev: string | number
  left_at: string | null
  joined_at: string
}

type ChatMessageRow = {
  id: string
  convo_id: string
  sender_id: string
  rev: string | number
  text: string
  embed: unknown | null
  facets: unknown[]
  reply_to_id: string | null
  sent_at: string
}

type ChatReactionRow = {
  convo_id: string
  message_id: string
  user_id: string
  value: string
  created_at: string
}

type ChatHiddenRow = {message_id: string}

type LikeRow = {post_id: string; actor_id?: string; created_at: string}
type RepostRow = {post_id: string; actor_id?: string; created_at: string}

type NotificationKind =
  'like' | 'repost' | 'follow' | 'reply' | 'mention' | 'quote'
type NotificationRow = {
  id: string
  recipient_id: string
  actor_id: string
  post_id: string | null
  kind: string
  notification_uri: string | null
  record: unknown
  reason_subject: string | null
  created_at: string
  read_at: string | null
}

type NotificationPreferencesRow = {
  app_preferences?: unknown
  chat_preferences?: unknown
}

const NOTIFICATION_KINDS = new Set<NotificationKind>([
  'like',
  'repost',
  'follow',
  'reply',
  'mention',
  'quote',
])

function isNotificationKind(kind: string): kind is NotificationKind {
  return NOTIFICATION_KINDS.has(kind as NotificationKind)
}

export const COLLECTIONS = {
  post: 'app.bsky.feed.post',
  like: 'app.bsky.feed.like',
  repost: 'app.bsky.feed.repost',
  follow: 'app.bsky.graph.follow',
  /** The owner's own profile record: display name, bio and avatar. */
  profile: 'app.bsky.actor.profile',
  chatDeclaration: 'chat.bsky.actor.declaration',
  block: 'app.bsky.graph.block',
} as const

export type ChapchapCollection = (typeof COLLECTIONS)[keyof typeof COLLECTIONS]

const SUPPORTED_COLLECTIONS = new Set<string>(Object.values(COLLECTIONS))

/** Whether the engine has a table-backed implementation for a collection. */
export function isSupportedCollection(
  collection: unknown,
): collection is ChapchapCollection {
  return typeof collection === 'string' && SUPPORTED_COLLECTIONS.has(collection)
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Post ids are uuids (the `chapchap_posts.id` primary key), so the last path
 * segment of an `at://.../app.bsky.feed.post/<id>` URI is the id itself.
 */
export function postIdFromUri(uri: unknown): string | null {
  if (typeof uri !== 'string') return null
  const rkey = uri.split('/').pop() ?? ''
  return UUID_PATTERN.test(rkey) ? rkey : null
}

export type ApplyWrite = {
  $type?: string
  collection: string
  rkey?: string
  value?: unknown
}

export type ApplyWriteResult =
  | {
      $type: 'com.atproto.repo.applyWrites#createResult'
      uri: string
      cid: string
      validationStatus: 'valid'
    }
  | {
      $type: 'com.atproto.repo.applyWrites#updateResult'
      uri: string
      cid: string
      validationStatus: 'valid'
    }
  | {$type: 'com.atproto.repo.applyWrites#deleteResult'}

/** `com.atproto.repo.applyWrites#create` etc. -> `create`. */
export function writeKind(write: ApplyWrite): string {
  const type = write.$type ?? ''
  const hash = type.indexOf('#')
  return hash === -1 ? 'create' : type.slice(hash + 1)
}

/** Derive the stored reply columns from a post record's `reply` strong refs. */
function replyIds(reply: unknown): {
  rootId: string | null
  parentId: string | null
} {
  const r = reply as
    {root?: {uri?: string}; parent?: {uri?: string}} | null | undefined
  if (!r) return {rootId: null, parentId: null}
  const parentId = postIdFromUri(r.parent?.uri)
  // A reply with no explicit root replies to the top of its own chain.
  return {rootId: postIdFromUri(r.root?.uri) ?? parentId, parentId}
}

function cfg(
  url: string,
  anonKey: string,
  fetch?: typeof globalThis.fetch,
  refreshAccessToken?: (accessToken: string) => Promise<string>,
) {
  return {
    origin: new URL(url).origin,
    anonKey,
    fetch: fetch ?? globalThis.fetch,
    refreshAccessToken,
  }
}

/**
 * Whether a PostgREST/GoTrue answer means *this access token* is no longer
 * usable, as opposed to the request being refused for some other reason.
 *
 * This used to be `status === 401 || <jwt-ish text>`, which misread every 401.
 * PostgREST also answers 401 for row-level-security refusals and for a policy
 * that evaluates `auth.uid()` to null, and GoTrue answers 401 for a token it
 * cannot verify - none of which means the *session* has expired. Treating them
 * as expiries rotated the refresh token and, when the rotation was rejected
 * too, destroyed the session of a perfectly signed-in user.
 *
 * Only the specific JWT/schema-cache codes count now. The text check stays in
 * addition to the code check because a proxy in front of PostgREST can rewrite
 * the body.
 */
async function isExpiredTokenResponse(response: Response): Promise<boolean> {
  if (response.status !== 400 && response.status !== 401) return false
  let body: {
    code?: string
    error?: string
    message?: string
    msg?: string
  } = {}
  try {
    const text = await response.clone().text()
    body = text ? (JSON.parse(text) as typeof body) : {}
  } catch {
    // A non-JSON body cannot identify an expiry; fall through to the text check
    // on an empty string, which never matches.
  }
  const code = `${body.code ?? ''}`
  // PGRST301/302/303: JWT problems PostgREST reports as such. GoTrue uses
  // `error_code`-style codes; `bad_jwt` and `session_not_found` both mean the
  // token is dead, and nothing else in the 401/400 space does.
  if (/PGRST30[123]|bad_jwt|session_not_found|JWTExpired/i.test(code)) {
    return true
  }
  const text = `${body.code ?? ''} ${body.error ?? ''} ${body.message ?? ''} ${body.msg ?? ''}`
  return /JWT expired|token is expired|invalid JWT/i.test(text)
}

const SUPABASE_FETCH_TIMEOUT_MS = 15_000

async function supabaseFetch(
  c: ReturnType<typeof cfg>,
  path: string,
  init: RequestInit,
  accessToken?: string,
): Promise<Response> {
  const run = async (token?: string) => {
    const headers = new Headers(init.headers)
    headers.set('apikey', c.anonKey)
    headers.set('Authorization', `Bearer ${token || c.anonKey}`)
    if (init.body && !headers.has('Content-Type'))
      headers.set('Content-Type', 'application/json')

    const controller = new AbortController()
    let timedOut = false
    const timeout = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, SUPABASE_FETCH_TIMEOUT_MS)
    const parentSignal = init.signal
    const abortFromParent = () => controller.abort()
    if (parentSignal?.aborted) controller.abort()
    else parentSignal?.addEventListener('abort', abortFromParent)
    try {
      return await c.fetch(`${c.origin}${path}`, {
        ...init,
        headers,
        signal: controller.signal,
      })
    } catch (error) {
      if (timedOut) {
        throw userFacingError('This is taking too long. Try again.')
      }
      throw error
    } finally {
      clearTimeout(timeout)
      parentSignal?.removeEventListener('abort', abortFromParent)
    }
  }
  let response = await run(accessToken)
  if (
    accessToken &&
    c.refreshAccessToken &&
    (await isExpiredTokenResponse(response))
  ) {
    const refreshedToken = await c.refreshAccessToken(accessToken)
    response = await run(refreshedToken)
    if (await isExpiredTokenResponse(response)) {
      throw new SessionTokenError('InvalidToken', 401)
    }
  }
  return response
}

/**
 * A failed PostgREST request, with the parts that make it diagnosable.
 *
 * `code` is Postgres's SQLSTATE as PostgREST returns it: `42501` permission
 * denied, `23505` unique violation, `23503` foreign key, `PGRST...` for
 * PostgREST's own errors. Keeping it is the difference between "An issue
 * occurred" and knowing that a write was refused by a missing grant rather
 * than by the network.
 *
 * `status` is the HTTP status, already mapped: a permission failure is 403,
 * not 500, because nothing went wrong with the server.
 */
export class ChapchapRequestError extends Error {
  readonly code: string | null
  readonly status: number
  readonly details: string | null

  constructor(
    message: string,
    {
      code,
      status,
      details,
    }: {code: string | null; status: number; details: string | null},
  ) {
    super(message)
    this.name = 'ChapchapRequestError'
    this.code = code
    this.status = status
    this.details = details
  }
}

/** Postgres SQLSTATEs that mean "this caller may not do that", not "it broke". */
function statusForCode(code: string | null, fallback: number): number {
  if (code === '42501') return 403
  return fallback
}

async function request<T>(
  c: ReturnType<typeof cfg>,
  path: string,
  init: RequestInit = {},
  accessToken?: string,
): Promise<T> {
  const res = await supabaseFetch(c, path, init, accessToken)
  if (!res.ok) {
    let message = `Supabase request failed (${res.status})`
    let code: string | null = null
    let details: string | null = null
    try {
      const body = await res.json()
      // PostgREST puts the SQLSTATE in `code` and the SQL detail in `details`.
      code = typeof body?.code === 'string' ? body.code : null
      details = typeof body?.details === 'string' ? body.details : null
      message = body?.msg || body?.error?.message || body?.message || message
      // `hint` often names the missing grant; keep it with the message.
      if (typeof body?.hint === 'string' && body.hint) {
        message = `${message} (${body.hint})`
      }
    } catch {
      // ignore non-JSON error bodies
    }
    throw new ChapchapRequestError(message, {
      code,
      status: statusForCode(code, res.status),
      details,
    })
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

/** Count rows with PostgREST's exact-count header without fetching the rows. */
async function requestCount(
  c: ReturnType<typeof cfg>,
  path: string,
  accessToken: string,
): Promise<number> {
  const headers = new Headers({
    apikey: c.anonKey,
    Authorization: `Bearer ${accessToken}`,
    Prefer: 'count=exact',
    Range: '0-0',
    'Range-Unit': 'items',
  })
  const res = await supabaseFetch(
    c,
    path,
    {method: 'HEAD', headers},
    accessToken,
  )
  if (!res.ok) throw new Error(`Supabase request failed (${res.status})`)
  const match = res.headers.get('content-range')?.match(/\/(\d+|\*)$/)
  if (match && match[1] !== '*') return Number(match[1])

  // Some PostgREST-compatible fakes and proxies omit Content-Range on HEAD.
  // Fall back to the same query with an explicit exact-count preference.
  const fallbackHeaders = new Headers(headers)
  fallbackHeaders.delete('Range')
  fallbackHeaders.delete('Range-Unit')
  const fallback = await supabaseFetch(
    c,
    path,
    {method: 'GET', headers: fallbackHeaders},
    accessToken,
  )
  if (!fallback.ok)
    throw new Error(`Supabase request failed (${fallback.status})`)
  const fallbackCount = fallback.headers
    .get('content-range')
    ?.match(/\/(\d+|\*)$/)
  if (fallbackCount && fallbackCount[1] !== '*') {
    return Number(fallbackCount[1])
  }
  const text = await fallback.text()
  const rows = text ? (JSON.parse(text) as unknown[]) : []
  return rows?.length ?? 0
}

async function currentUserId(c: ReturnType<typeof cfg>, accessToken: string) {
  return (await currentUser(c, accessToken)).id
}

/** The Supabase auth user behind an access token. */
async function currentUser(
  c: ReturnType<typeof cfg>,
  accessToken: string,
): Promise<{id: string; isGuest: boolean}> {
  const user = await request<{
    id: string
    email?: string
    is_anonymous?: boolean
  }>(c, '/auth/v1/user', {}, accessToken)
  if (!user?.id) throw new Error('Unable to resolve current user')
  return {id: user.id, isGuest: Boolean(user.is_anonymous)}
}

/**
 * The identity a request runs as.
 *
 * Enrolled accounts have a profile row, which is what scopes them to a school.
 * Guests are anonymous auth users with no profile at all; their reads are
 * scoped by the row-level security policies from migration 009 instead, so
 * `profile` stays null and nothing here may dereference it without checking.
 */
type Viewer = {
  userId: string
  isGuest: boolean
  profile: ProfileRow | null
}

async function viewerFor(
  c: ReturnType<typeof cfg>,
  accessToken: string,
): Promise<Viewer> {
  const user = await currentUser(c, accessToken)
  const profiles = await request<ProfileRow[]>(
    c,
    `/rest/v1/chapchap_profiles?select=*&id=eq.${encodeURIComponent(user.id)}&limit=1`,
    {},
    accessToken,
  )
  const profile = profiles?.[0] ?? null
  // A password account without a profile is still an unenrolled account, not a
  // guest: only an anonymous auth user is allowed to be profile-less.
  if (!profile && !user.isGuest)
    throw new Error('Current user is not enrolled in a school')
  return {userId: user.id, isGuest: user.isGuest || !profile, profile}
}

/**
 * Resolve the enrolled profile of the requesting account.
 *
 * Every write goes through this, which is what keeps guests read-only on the
 * client as well: the database refuses guest writes, and failing here with the
 * guest wording keeps the surface legible instead of returning a bare 500.
 */
async function profileForUser(
  c: ReturnType<typeof cfg>,
  accessToken: string,
): Promise<ProfileRow> {
  const viewer = await viewerFor(c, accessToken)
  if (!viewer.profile) throw new Error(GUEST_READ_ONLY_MESSAGE)
  return viewer.profile
}

/**
 * The viewer's own like/repost URIs, keyed by post id.
 *
 * Guests have no rows in either table, so they short-circuit to empty maps
 * rather than querying with a null actor id.
 */
async function viewerReactions(
  c: ReturnType<typeof cfg>,
  viewer: Viewer,
  accessToken: string,
  viewerDid: string,
  postIds: readonly string[],
): Promise<PostViewContext> {
  const likesByPost = new Map<string, string>()
  const repostsByPost = new Map<string, string>()
  if (!viewer.profile || !postIds.length) {
    return {viewerDid, likesByPost, repostsByPost}
  }
  const ids = Array.from(new Set(postIds.filter(Boolean)))
  for (let offset = 0; offset < ids.length; offset += 100) {
    const chunk = ids.slice(offset, offset + 100)
    const postFilter = `in.(${chunk.map(encodeURIComponent).join(',')})`
    const [likes, reposts] = await Promise.all([
      request<LikeRow[]>(
        c,
        `/rest/v1/chapchap_post_likes?select=post_id&actor_id=eq.${encodeURIComponent(viewer.profile.id)}&post_id=${postFilter}`,
        {},
        accessToken,
      ),
      request<RepostRow[]>(
        c,
        `/rest/v1/chapchap_post_reposts?select=post_id&actor_id=eq.${encodeURIComponent(viewer.profile.id)}&post_id=${postFilter}`,
        {},
        accessToken,
      ),
    ])
    for (const like of likes || []) {
      likesByPost.set(
        like.post_id,
        `at://${viewerDid}/app.bsky.feed.like/${like.post_id}`,
      )
    }
    for (const repost of reposts || []) {
      repostsByPost.set(
        repost.post_id,
        `at://${viewerDid}/app.bsky.feed.repost/${repost.post_id}`,
      )
    }
  }
  return {viewerDid, likesByPost, repostsByPost}
}

/** Record a notification triggered by the current actor. */
async function notify(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  {
    recipientId,
    actorId,
    postId,
    kind,
    notificationUri,
    record,
    reasonSubject,
  }: {
    recipientId: string
    actorId: string
    postId: string | null
    kind: NotificationKind
    notificationUri: string
    record: unknown
    reasonSubject: string | null
  },
) {
  if (!recipientId || recipientId === actorId) return // no self-notifications
  await request(
    c,
    '/rest/v1/chapchap_notifications',
    {
      method: 'POST',
      body: JSON.stringify([
        {
          recipient_id: recipientId,
          actor_id: actorId,
          post_id: postId,
          kind,
          notification_uri: notificationUri,
          record,
          reason_subject: reasonSubject,
          created_at: toDatetimeString(new Date()),
        },
      ]),
    },
    accessToken,
  )
}

/** Notification delivery is a separate request after the primary write commits. */
async function notifyBestEffort(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  payload: Parameters<typeof notify>[2],
): Promise<void> {
  try {
    await notify(c, accessToken, payload)
  } catch (error) {
    // Do not log the record, message body, or the server's potentially sensitive
    // error text. A stable outcome and structured code make failures countable.
    logger.warn('ChapChap notification delivery skipped', {
      outcome: 'skipped',
      kind: payload.kind,
      actorId: payload.actorId,
      recipientId: payload.recipientId,
      code: error instanceof ChapchapRequestError ? error.code : null,
      status: error instanceof ChapchapRequestError ? error.status : null,
    })
  }
}

function profileViewBasic(
  row: ProfileRow,
  did: string,
  avatar?: app.bsky.actor.defs.ProfileViewBasic['avatar'],
  declaration?: ChatDeclarationRow,
): app.bsky.actor.defs.ProfileViewBasic {
  return {
    $type: 'app.bsky.actor.defs#profileViewBasic' as const,
    did: did as DidString,
    handle: row.handle as HandleString,
    displayName: row.display_name || undefined,
    avatar,
    associated: declaration
      ? {
          $type: 'app.bsky.actor.defs#profileAssociated' as const,
          chat: {
            $type: 'app.bsky.actor.defs#profileAssociatedChat' as const,
            allowIncoming: declaration.allow_incoming,
            allowGroupInvites: declaration.allow_group_invites ?? undefined,
          },
        }
      : undefined,
  }
}

/** Verification state for official (verified) accounts. */
function verificationStateFor(
  row: ProfileRow,
): app.bsky.actor.defs.VerificationState | undefined {
  if (!row.verified) return undefined
  return {
    $type: 'app.bsky.actor.defs#verificationState' as const,
    verifiedStatus: 'valid',
    trustedVerifierStatus: 'none',
    verifications: [],
  }
}

/** Build a full ProfileView (with school/role labels + verification) for a row. */
function profileViewFor(
  row: ProfileRow,
  did: string,
  _schoolName: string,
  viewerDid: string | null,
  following: boolean | null,
  followedBy: boolean | null,
  avatar?: app.bsky.actor.defs.ProfileView['avatar'],
  declaration?: ChatDeclarationRow,
): app.bsky.actor.defs.ProfileView {
  return {
    $type: 'app.bsky.actor.defs#profileView' as const,
    did: did as DidString,
    handle: row.handle as HandleString,
    displayName: row.display_name || undefined,
    description: row.description?.trim() ? row.description : undefined,
    avatar,
    verification: verificationStateFor(row),
    associated: declaration
      ? {
          $type: 'app.bsky.actor.defs#profileAssociated' as const,
          chat: {
            $type: 'app.bsky.actor.defs#profileAssociatedChat' as const,
            allowIncoming: declaration.allow_incoming,
            allowGroupInvites: declaration.allow_group_invites ?? undefined,
          },
        }
      : undefined,
    createdAt: row.created_at as DatetimeString,
    indexedAt: row.created_at as DatetimeString,
    viewer: {
      $type: 'app.bsky.actor.defs#viewerState' as const,
      following: following
        ? (`at://${viewerDid}/app.bsky.graph.follow/${row.id}` as AtUriString)
        : undefined,
      followedBy: followedBy
        ? (`at://${viewerDid}/app.bsky.graph.follow/${didForUser(row.id)}` as AtUriString)
        : undefined,
    },
  }
}

type ProfileCountsRow = {
  profile_id: string
  followers_count: number
  follows_count: number
  posts_count: number
}

/** Build the detailed view returned only by actor.getProfile(s). */
function profileViewDetailedFor(
  row: ProfileRow,
  did: string,
  schoolName: string,
  viewerDid: string | null,
  following: boolean | null,
  followedBy: boolean | null,
  images: ProfileImages | undefined,
  counts: ProfileCountsRow | undefined,
  declaration?: ChatDeclarationRow,
): app.bsky.actor.defs.ProfileViewDetailed {
  return {
    ...profileViewFor(
      row,
      did,
      schoolName,
      viewerDid,
      following,
      followedBy,
      images?.avatar,
      declaration,
    ),
    $type: 'app.bsky.actor.defs#profileViewDetailed' as const,
    // These text fields are always present in the detailed response; the DB
    // uses empty strings for fields the profile owner has not set.
    displayName: row.display_name ?? '',
    description: row.description ?? '',
    banner: images?.banner,
    followersCount: counts?.followers_count ?? 0,
    followsCount: counts?.follows_count ?? 0,
    postsCount: counts?.posts_count ?? 0,
  }
}

/** The actor profile record, as the client stores and reads it. */
type ActorProfileRecord = {
  $type?: string
  displayName?: string
  description?: string
  avatar?: unknown
  banner?: unknown
}

/** Lexicon limits, mirrored here so a bad write fails before the database. */
const MAX_DISPLAY_NAME = 64
const MAX_DESCRIPTION = 1000

/** `<owner uuid>/<sha256 hex>.<ext>` -> the digest, or null for a foreign path. */
export function digestFromBlobPath(path: string): string | null {
  const match = /^[0-9a-f-]{36}\/([0-9a-f]{64})\.[A-Za-z0-9+_-]+$/.exec(path)
  return match ? match[1] : null
}

/** A blob ref (valid CID) for a stored blob path, for `app.bsky.actor.profile`. */
function blobRefForPath(
  path: string,
): {$type: 'blob'; ref: {$link: string}} | null {
  const digest = digestFromBlobPath(path)
  if (!digest) return null
  const bytes = new Uint8Array(32)
  for (let i = 0; i < 32; i++) {
    bytes[i] = Number.parseInt(digest.slice(i * 2, i * 2 + 2), 16)
  }
  return {
    $type: 'blob' as const,
    ref: {$link: blobCid(createMultihashDigest(0x12, bytes))},
  }
}

/** Find the stored blob a client just uploaded, by owner and digest. */
async function findBlobPath(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  ownerId: string,
  digest: string,
): Promise<string | null> {
  const rows = await request<{path: string}[]>(
    c,
    `/rest/v1/chapchap_blobs?select=path&owner_id=eq.${encodeURIComponent(
      ownerId,
    )}&path=like.*${encodeURIComponent(digest)}*&limit=1`,
    {},
    accessToken,
  )
  return rows?.[0]?.path ?? null
}

/** The caller's profile record, built from their own row. */
async function profileRecordFor(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  row: ProfileRow,
): Promise<ActorProfileRecord> {
  const record: ActorProfileRecord = {
    $type: 'app.bsky.actor.profile',
    displayName: row.display_name || undefined,
    description: row.description?.trim() ? row.description : undefined,
  }
  if (row.avatar_path) {
    const ref = blobRefForPath(row.avatar_path)
    if (ref) record.avatar = ref
  }
  if (row.banner_path) {
    const ref = blobRefForPath(row.banner_path)
    if (ref) record.banner = ref
  }
  return record
}

/**
 * Write the profile columns a profile record owns. Only the user-editable
 * fields granted in migrations 013 and 014 are touched, so a profile write can
 * never change a role, a school or a verification badge.
 */
async function writeProfileRow(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  profile: {id: string},
  record: unknown,
): Promise<void> {
  const next = (record ?? {}) as ActorProfileRecord
  const displayName = (next.displayName ?? '').trim()
  if (displayName.length > MAX_DISPLAY_NAME) {
    throw new Error(
      `Display name is too long (${MAX_DISPLAY_NAME} characters max)`,
    )
  }
  const description = next.description ?? ''
  if (description.length > MAX_DESCRIPTION) {
    throw new Error(`Bio is too long (${MAX_DESCRIPTION} characters max)`)
  }
  const patch: Record<string, unknown> = {
    display_name: displayName,
    description,
  }

  const avatarDigest = next.avatar ? blobRefDigest(next.avatar) : null
  if (next.avatar && !avatarDigest) throw new Error('Invalid avatar')
  if (avatarDigest) {
    const path = await findBlobPath(c, accessToken, profile.id, avatarDigest)
    // Claiming someone else's upload, or one that never landed, is a client
    // error - not something to store and show as a broken avatar.
    if (!path) throw new Error('Avatar upload not found')
    patch.avatar_path = path
  } else {
    patch.avatar_path = null
  }

  const bannerDigest = next.banner ? blobRefDigest(next.banner) : null
  if (next.banner && !bannerDigest) throw new Error('Invalid banner')
  if (bannerDigest) {
    const path = await findBlobPath(c, accessToken, profile.id, bannerDigest)
    if (!path) throw new Error('Banner upload not found')
    patch.banner_path = path
  } else {
    patch.banner_path = null
  }
  await request(
    c,
    `/rest/v1/chapchap_profiles?id=eq.${encodeURIComponent(profile.id)}`,
    {method: 'PATCH', body: JSON.stringify(patch)},
    accessToken,
  )
}

/** Resolve the avatars of a set of profiles in one query each page. */
async function avatarsFor(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  rows: ProfileRow[],
): Promise<Map<string, app.bsky.actor.defs.ProfileViewBasic['avatar']>> {
  const byPath = await blobUrlsByPath(
    c,
    accessToken,
    rows.map(row => row.avatar_path ?? '').filter(Boolean),
  )
  const out = new Map<string, app.bsky.actor.defs.ProfileViewBasic['avatar']>()
  for (const row of rows) {
    const url = row.avatar_path ? byPath.get(row.avatar_path) : undefined
    // A data URL is a URI with a scheme, which is exactly what the field wants.
    if (url)
      out.set(row.id, url as app.bsky.actor.defs.ProfileViewBasic['avatar'])
  }
  return out
}

type ProfileImages = {
  avatar?: app.bsky.actor.defs.ProfileViewDetailed['avatar']
  banner?: app.bsky.actor.defs.ProfileViewDetailed['banner']
}

/** Resolve any profile avatar/banner blobs for detailed profile responses. */
async function profileImagesFor(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  rows: ProfileRow[],
): Promise<Map<string, ProfileImages>> {
  const byPath = await blobUrlsByPath(
    c,
    accessToken,
    rows.flatMap(row => [row.avatar_path ?? '', row.banner_path ?? '']),
  )
  const out = new Map<string, ProfileImages>()
  for (const row of rows) {
    const avatar = row.avatar_path ? byPath.get(row.avatar_path) : undefined
    const banner = row.banner_path ? byPath.get(row.banner_path) : undefined
    out.set(row.id, {
      avatar: avatar as ProfileImages['avatar'],
      banner: banner as ProfileImages['banner'],
    })
  }
  return out
}

/**
 * Fetch every profile (and school names) the viewer can read.
 *
 * Enrolled accounts are scoped by their school's network. Guest scope comes
 * from the grant RPC: school grants query only that campus, while network-only
 * grants may query that network. RLS independently enforces the same boundary.
 */
async function networkProfiles(
  c: ReturnType<typeof cfg>,
  accessToken: string,
): Promise<{
  rows: ProfileRow[]
  schools: Record<string, string>
  viewer: Viewer
}> {
  const viewer = await viewerFor(c, accessToken)
  if (viewer.profile) {
    const school = await request<{network_id: string}[]>(
      c,
      `/rest/v1/chapchap_schools?select=network_id&id=eq.${encodeURIComponent(viewer.profile.school_id)}&limit=1`,
      {},
      accessToken,
    )
    const networkId = school?.[0]?.network_id
    if (!networkId) return {rows: [], schools: {}, viewer}
    const networkSchools = await request<{id: string; name: string}[]>(
      c,
      `/rest/v1/chapchap_schools?select=id%2Cname&network_id=eq.${encodeURIComponent(networkId)}`,
      {},
      accessToken,
    )
    const schools = Object.fromEntries(
      (networkSchools || []).map(s => [s.id, s.name]),
    )
    const schoolIds = Object.keys(schools)
    if (!schoolIds.length) return {rows: [], schools, viewer}
    const rows = await request<ProfileRow[]>(
      c,
      `/rest/v1/chapchap_profiles?select=*&school_id=in.(${schoolIds.map(encodeURIComponent).join(',')})`,
      {},
      accessToken,
    )
    return {
      rows: (rows || []).sort((a, b) => a.handle.localeCompare(b.handle)),
      schools,
      viewer,
    }
  }
  const grantedSchool = await request<string | null>(
    c,
    '/rest/v1/rpc/chapchap_guest_school',
    {method: 'POST', body: '{}'},
    accessToken,
  )
  let scopedSchools: {id: string; name: string}[] = []
  if (grantedSchool) {
    scopedSchools = await request<{id: string; name: string}[]>(
      c,
      `/rest/v1/chapchap_schools?select=id%2Cname&id=eq.${encodeURIComponent(grantedSchool)}`,
      {},
      accessToken,
    )
  } else {
    const grantedNetwork = await request<string | null>(
      c,
      '/rest/v1/rpc/chapchap_guest_network',
      {method: 'POST', body: '{}'},
      accessToken,
    )
    if (grantedNetwork) {
      scopedSchools = await request<{id: string; name: string}[]>(
        c,
        `/rest/v1/chapchap_schools?select=id%2Cname&network_id=eq.${encodeURIComponent(grantedNetwork)}`,
        {},
        accessToken,
      )
    }
  }
  const schools = Object.fromEntries(
    (scopedSchools || []).map(s => [s.id, s.name]),
  )
  const schoolIds = Object.keys(schools)
  if (!schoolIds.length) return {rows: [], schools, viewer}
  const rows = await request<ProfileRow[]>(
    c,
    `/rest/v1/chapchap_profiles?select=*&school_id=in.(${schoolIds.map(encodeURIComponent).join(',')})`,
    {},
    accessToken,
  )
  return {
    rows: (rows || []).sort((a, b) => a.handle.localeCompare(b.handle)),
    schools,
    viewer,
  }
}

async function profilesByIds(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  ids: string[],
): Promise<ProfileRow[]> {
  const unique = Array.from(new Set(ids))
  if (!unique.length) return []
  return (
    (await request<ProfileRow[]>(
      c,
      `/rest/v1/chapchap_profiles?select=*&id=in.(${unique.map(encodeURIComponent).join(',')})`,
      {},
      accessToken,
    )) || []
  )
}

async function chatDeclarationsFor(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  ids: string[],
): Promise<Map<string, ChatDeclarationRow>> {
  const unique = Array.from(new Set(ids))
  if (!unique.length) return new Map()
  const rows = await request<ChatDeclarationRow[]>(
    c,
    `/rest/v1/chapchap_chat_declarations?select=user_id,allow_incoming,allow_group_invites&user_id=in.(${unique.map(encodeURIComponent).join(',')})`,
    {},
    accessToken,
  )
  return new Map((rows || []).map(row => [row.user_id, row]))
}

/** Profiles among `targetIds` which follow `viewerId`. */
async function followedByAmong(
  c: ReturnType<typeof cfg>,
  viewerId: string | null,
  targetIds: string[],
  accessToken: string,
): Promise<Set<string>> {
  const unique = Array.from(new Set(targetIds))
  if (!viewerId || !unique.length) return new Set()
  const rows = await request<{follower_id: string}[]>(
    c,
    `/rest/v1/chapchap_follows?select=follower_id&follower_id=in.(${unique.map(encodeURIComponent).join(',')})&followed_id=eq.${encodeURIComponent(viewerId)}`,
    {},
    accessToken,
  )
  return new Set((rows || []).map(row => row.follower_id))
}

/** Resolve an actor (handle or did) to a network profile row. */
function resolveActor(
  actor: string,
  rows: ProfileRow[],
): ProfileRow | undefined {
  const byHandle = rows.find(r => r.handle === actor)
  if (byHandle) return byHandle
  if (actor.startsWith('did:')) {
    return rows.find(r => didForUser(r.id) === actor)
  }
  return undefined
}

/**
 * Look a profile up by handle *or* did, without loading the network.
 *
 * `resolveActor` does this against rows a caller already fetched, but the author
 * feed has no such list - it needs the one actor and nothing else. Asking
 * PostgREST for `handle=eq.` alone is what made a DID-scoped author feed look
 * like a missing account.
 */
async function profileForIdentifier(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  actor: string,
): Promise<ProfileRow | undefined> {
  if (!actor) return undefined
  if (actor.startsWith('did:')) {
    /*
     * DIDs are derived from the profile's uuid (`didForUser`, a hash), so they
     * cannot be reversed into an id in PostgREST. Read the same network-scoped
     * list the read paths already use and resolve in memory; it is one query,
     * the same one `getProfile` makes.
     */
    try {
      const {rows} = await networkProfiles(c, accessToken)
      return resolveActor(actor, rows)
    } catch {
      return undefined
    }
  }
  const rows = await request<ProfileRow[]>(
    c,
    `/rest/v1/chapchap_profiles?select=*&handle=eq.${encodeURIComponent(actor)}&limit=1`,
    {},
    accessToken,
  )
  return rows?.[0]
}

/**
 * Whether a stored post carries an image embed - what the Media tab shows.
 *
 * The canonical record is the source of truth (the `record` column keeps the
 * full post), so this reads it rather than trusting a denormalised flag that
 * does not exist. Only `app.bsky.embed.images` counts: that is the input shape
 * the composer writes and the one `embedViewFor` turns into the `#view` the
 * client renders. Matching on the prefix would also count a stored view, which
 * the viewer returns no embed for.
 */
function hasImageEmbed(row: PostRow): boolean {
  const record = row.record as
    {embed?: {$type?: string; images?: unknown[]}} | null | undefined
  const embed = record?.embed
  if (!embed || embed.$type !== 'app.bsky.embed.images') return false
  return Array.isArray(embed.images) && embed.images.length > 0
}

/**
 * Whether a post belongs on `posts_and_author_threads`: top-level posts, plus
 * replies that continue a thread the author started.
 *
 * `root_id` is the id of the thread's first post (see `replyIds`), so a reply is
 * the author's own thread when its root is one of *this* author's posts. The
 * caller passes the set of the author's post ids it has already seen, and the
 * walk adds roots as it goes, which is what lets a self-thread of several
 * generations stay together on the tab.
 *
 * A reply whose root is not in the set belongs to somebody else's thread and is
 * left to the Replies tab.
 */
function isAuthorThreadPost(row: PostRow, authorPostIds: Set<string>): boolean {
  if (!row.reply_to_id) return true
  if (!row.root_id) return false
  return authorPostIds.has(row.root_id)
}

/**
 * The people a suggestion surface should offer: the viewer's own school, minus
 * themselves, minus anyone blocked in either direction.
 *
 * Every candidate on this backend is a variation on one question - "who else is
 * here that I could follow?" - so the pool is computed once and each surface
 * narrows it. `unfollowedOnly` is what separates a *suggestion* from a roster:
 * Explore's "People to follow" already filters locally, but the composer's
 * post-follow suggestions must not re-offer an account the viewer already
 * follows.
 */
async function schoolSuggestionPool(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  {
    limit = 25,
    unfollowedOnly = false,
    excludeIds = [],
  }: {limit?: number; unfollowedOnly?: boolean; excludeIds?: string[]},
) {
  const {rows, schools, viewer} = await networkProfiles(c, accessToken)
  const mySchool = viewer.profile?.school_id
  const excluded = new Set(excludeIds.filter(Boolean))
  const candidates = rows.filter(row => {
    if (row.id === viewer.profile?.id) return false
    if (excluded.has(row.id)) return false
    if (mySchool && row.school_id !== mySchool) return false
    return true
  })
  const candidateIds = candidates.map(row => row.id)
  const [avatars, followed, followedBy, declarations] = await Promise.all([
    avatarsFor(c, accessToken, candidates),
    followedAmong(c, viewer.profile?.id ?? null, candidateIds, accessToken),
    followedByAmong(c, viewer.profile?.id ?? null, candidateIds, accessToken),
    chatDeclarationsFor(c, accessToken, candidateIds),
  ])
  const viewerDid = didForUser(viewer.userId)
  const views = candidates
    .filter(row => !unfollowedOnly || !followed.has(row.id))
    .slice(0, Math.max(limit, 0))
    .map(row =>
      profileViewFor(
        row,
        didForUser(row.id),
        schools[row.school_id] ?? '',
        viewerDid,
        followed.has(row.id),
        followedBy.has(row.id),
        avatars.get(row.id),
        declarations.get(row.id),
      ),
    )
  return {views, schools, rows, viewer, followed}
}

/** Whether `follower` follows `followed`. */
async function isFollowing(
  c: ReturnType<typeof cfg>,
  followerId: string,
  followedId: string,
  accessToken: string,
): Promise<boolean> {
  const rows = await request<{actor_id: string}[]>(
    c,
    `/rest/v1/chapchap_follows?select=follower_id&follower_id=eq.${encodeURIComponent(followerId)}&followed_id=eq.${encodeURIComponent(followedId)}&limit=1`,
    {},
    accessToken,
  )
  return Boolean(rows?.[0])
}

/**
 * Which of `ids` the viewer follows, in one query.
 *
 * Profile lists need this per row; asking once per profile turned a 50-person
 * follower list into 50 requests.
 */
async function followedAmong(
  c: ReturnType<typeof cfg>,
  viewerId: string | null,
  ids: string[],
  accessToken: string,
): Promise<Set<string>> {
  if (!viewerId || !ids.length) return new Set()
  const rows = await request<{followed_id: string}[]>(
    c,
    `/rest/v1/chapchap_follows?select=followed_id&follower_id=eq.${encodeURIComponent(
      viewerId,
    )}&followed_id=in.(${ids.map(encodeURIComponent).join(',')})`,
    {},
    accessToken,
  )
  return new Set((rows || []).map(row => row.followed_id))
}

/** Load detailed profile counters with one RLS-respecting RPC for a page. */
async function profileCountsFor(
  c: ReturnType<typeof cfg>,
  ids: string[],
  accessToken: string,
): Promise<Map<string, ProfileCountsRow>> {
  const uniqueIds = Array.from(new Set(ids))
  if (!uniqueIds.length) return new Map()
  const counts = await request<ProfileCountsRow[]>(
    c,
    '/rest/v1/rpc/chapchap_profile_counts',
    {
      method: 'POST',
      body: JSON.stringify({p_profile_ids: uniqueIds}),
    },
    accessToken,
  )
  return new Map((counts || []).map(row => [row.profile_id, row]))
}

/**
 * Base64 -> bytes, for `{bytes}` fields in a record. `atob` is an ES2020 builtin
 * and is what Hermes provides; `Buffer` is not.
 */
function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

/**
 * Rewrite a record's atproto JSON into what dag-cbor can encode.
 *
 * Records arrive here as plain JSON (the fetch handler parses the request body),
 * where a link is `{$link: 'bafkrei...'}` and bytes are `{bytes: '...'}`. dag-cbor
 * only knows how to encode real `CID` and `Uint8Array` values - given a map it
 * throws `undefinedEncoder`, which is what made an image post or an avatar save
 * fail while the CID was being computed. Properties whose value is `undefined`
 * are dropped for the same reason.
 */
async function toDagCborValue(value: unknown): Promise<unknown> {
  if (Array.isArray(value)) {
    return await Promise.all(value.map(v => toDagCborValue(v)))
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    const keys = Object.keys(obj)
    if (keys.length === 1 && typeof obj.$link === 'string') {
      try {
        return CID.parse(obj.$link)
      } catch {
        // A record that carries a link which is not a CID cannot be addressed;
        // say so instead of letting dag-cbor throw an opaque encoder error.
        throw new Error('Invalid blob reference')
      }
    }
    if (keys.length === 1 && typeof obj.bytes === 'string') {
      return base64ToBytes(obj.bytes)
    }
    const out: Record<string, unknown> = {}
    for (const key of keys) {
      if (obj[key] === undefined) continue
      out[key] = await toDagCborValue(obj[key])
    }
    return out
  }
  return value
}

async function cidFor(record: unknown): Promise<string> {
  const {encode} = await import('@ipld/dag-cbor')
  const hasher = Hasher.from({
    name: 'sha2-256',
    code: 0x12,
    encode: input => new Uint8Array(sha256.arrayBuffer(input)),
  })
  const digest = await hasher.digest(encode(await toDagCborValue(record)))
  return CID.createV1(0x71, digest).toString()
}

function subjectRefId(subject: unknown): string | null {
  if (!subject || typeof subject !== 'object') return null
  const strongRef = subject as Record<string, unknown>
  const internalRef = strongRef.__atproto_ref__
  const internalUri =
    internalRef && typeof internalRef === 'object'
      ? (internalRef as {uri?: unknown}).uri
      : undefined
  const uri =
    typeof strongRef.uri === 'string'
      ? strongRef.uri
      : typeof internalUri === 'string'
        ? internalUri
        : undefined
  if (uri) return postIdFromUri(uri)

  // Backwards compatibility for local tests/data that represented a UUID rkey
  // in the `cid` slot. Real strong refs carry an AT-URI and a CID, never a UUID
  // as the CID, so this cannot mistake a valid CID for a database post id.
  const legacyId =
    internalRef && typeof internalRef === 'object'
      ? (internalRef as {cid?: unknown}).cid
      : strongRef.cid
  return typeof legacyId === 'string' && UUID_PATTERN.test(legacyId)
    ? legacyId
    : null
}

function quotePostId(embed: unknown): string | null {
  if (!embed || typeof embed !== 'object') return null
  const record = (embed as {record?: unknown}).record
  if (!record || typeof record !== 'object') return null
  const ref = (record as {record?: unknown}).record ?? record
  if (!ref || typeof ref !== 'object') return null
  return postIdFromUri((ref as {uri?: unknown}).uri)
}

function mentionDids(record: unknown): string[] {
  if (!record || typeof record !== 'object') return []
  const facets = (record as {facets?: unknown}).facets
  if (!Array.isArray(facets)) return []
  const dids = new Set<string>()
  for (const facet of facets) {
    if (!facet || typeof facet !== 'object') continue
    const features = (facet as {features?: unknown}).features
    if (!Array.isArray(features)) continue
    for (const feature of features) {
      if (!feature || typeof feature !== 'object') continue
      const item = feature as {$type?: unknown; did?: unknown}
      if (
        item.$type === 'app.bsky.richtext.facet#mention' &&
        typeof item.did === 'string' &&
        item.did.startsWith('did:')
      ) {
        dids.add(item.did)
      }
    }
  }
  return [...dids]
}

function parseNotificationCursor(
  cursor: string,
): {createdAt: string; id?: string} | undefined {
  const separator = cursor.lastIndexOf('~')
  const createdAt = separator >= 0 ? cursor.slice(0, separator) : cursor
  const id = separator >= 0 ? cursor.slice(separator + 1) : undefined
  if (!createdAt || !Number.isFinite(Date.parse(createdAt))) return
  return id ? {createdAt, id} : {createdAt}
}

function notificationCursor(row: NotificationRow): string {
  return `${row.created_at}~${row.id}`
}

async function getNotificationRows(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  {
    recipientId,
    limit,
    cursor,
    reasons,
    actorIds,
  }: {
    recipientId: string
    limit: number
    cursor?: string
    reasons?: string[]
    actorIds?: string[]
  },
): Promise<NotificationRow[]> {
  const allowedReasons = reasons?.filter(isNotificationKind)
  if (allowedReasons && allowedReasons.length === 0) return []
  if (actorIds && actorIds.length === 0) return []

  const pageSize = Math.max(1, Math.min(100, Math.floor(limit)))
  let query =
    `/rest/v1/chapchap_notifications?select=id,recipient_id,actor_id,post_id,kind,notification_uri,record,reason_subject,created_at,read_at` +
    `&recipient_id=eq.${encodeURIComponent(recipientId)}` +
    `&order=created_at.desc,id.desc&limit=${pageSize}`
  if (cursor) {
    const parsed = parseNotificationCursor(cursor)
    if (parsed?.id) {
      const filter = `(created_at.lt.${parsed.createdAt},and(created_at.eq.${parsed.createdAt},id.lt.${parsed.id}))`
      query += `&or=${encodeURIComponent(filter)}`
    } else if (parsed) {
      query += `&created_at=lt.${encodeURIComponent(parsed.createdAt)}`
    }
  }
  if (allowedReasons) {
    query += `&kind=in.${encodeURIComponent(`(${allowedReasons.join(',')})`)}`
  }
  if (actorIds) {
    query += `&actor_id=in.${encodeURIComponent(`(${actorIds.join(',')})`)}`
  }
  const rows = await request<NotificationRow[]>(c, query, {}, accessToken)
  return rows || []
}

async function getPostsById(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  ids: string[],
): Promise<Map<string, PostRow>> {
  const uniqueIds = [...new Set(ids.filter(Boolean))]
  if (!uniqueIds.length) return new Map()
  const rows = await request<PostRow[]>(
    c,
    `/rest/v1/chapchap_posts?select=*&id=in.${encodeURIComponent(`(${uniqueIds.join(',')})`)}`,
    {},
    accessToken,
  )
  return new Map((rows || []).map(row => [row.id, row]))
}

/** A row of `chapchap_blobs` as PostgREST serialises it. */
type BlobRow = {path: string; content_type: string; bytes: string}

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/**
 * PostgREST serialises `bytea` as a hex string (`\x616263`), not base64, so a
 * bare `data:` URL cannot be built from it. This is a straight hex-to-base64
 * encoder; it exists instead of `Buffer` so the same code runs on Hermes.
 */
const BASE64_CHUNK = 0x8000

/** Base64-encode bytes without spreading the whole array into one call. */
function bytesToBase64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) {
    const chunk = bytes.subarray(i, i + BASE64_CHUNK)
    out += btoa(String.fromCharCode.apply(null, chunk as unknown as number[]))
  }
  return out
}

/**
 * Encode bytes for a `bytea` column: PostgREST takes the text form `\x616263`.
 *
 * The alternative - a bare base64 string - is silently stored as the ASCII of
 * that string rather than as bytes, which is the bug this replaced.
 */
function bytesToByteaHex(bytes: Uint8Array): string {
  let out = '\\x'
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0')
  }
  return out
}

export function byteaToBase64(value: string): string {
  const hex = value.startsWith('\\x') ? value.slice(2) : value
  if (hex.length === 0) return ''
  const bytes: number[] = []
  for (let i = 0; i < hex.length; i += 2) {
    const byte = Number.parseInt(hex.slice(i, i + 2), 16)
    if (Number.isNaN(byte)) return ''
    bytes.push(byte)
  }
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    const triple = (a << 16) | ((b ?? 0) << 8) | (c ?? 0)
    out += BASE64_ALPHABET[(triple >> 18) & 63]
    out += BASE64_ALPHABET[(triple >> 12) & 63]
    out += b === undefined ? '=' : BASE64_ALPHABET[(triple >> 6) & 63]
    out += c === undefined ? '=' : BASE64_ALPHABET[triple & 63]
  }
  return out
}

/** A blob row as something `<Image source={{uri}}>` can render. */
function blobDataUrl(row: BlobRow): string {
  return `data:${row.content_type};base64,${byteaToBase64(row.bytes)}`
}

/** sha256, as multiformats wants it (Hermes has no `crypto.subtle`). */
function sha256Hasher() {
  return Hasher.from({
    name: 'sha2-256',
    code: 0x12,
    encode: input => new Uint8Array(sha256.arrayBuffer(input)),
  })
}

/** CIDv1 with the raw codec - the `$link` a lexicon blob ref carries. */
function blobCid(digest: Parameters<typeof CID.createV1>[1]): string {
  return CID.createV1(0x55, digest).toString()
}

/**
 * The sha256 hex digest behind a blob ref, whatever form it arrived in.
 *
 * A lexicon `blob` is `{$type: 'blob', ref: {$link: cid}, mimeType, size}`, but
 * raw links (`{$link: cid}`) and the old `urn:sha256:<hex>` form both reach this
 * function too - image embeds store the inner ref, profiles store the whole
 * BlobRef. All three resolve here so callers never have to know which is which.
 */
export function blobRefDigest(ref: unknown): string | null {
  const value = (ref ?? null) as {
    $link?: unknown
    ref?: {$link?: unknown} | string
  } | null
  const nested = value?.ref
  const link =
    typeof nested === 'string'
      ? nested
      : typeof nested?.$link === 'string'
        ? nested.$link
        : typeof value?.$link === 'string'
          ? value.$link
          : null
  if (!link || typeof link !== 'string') return null
  const urn = /^urn:sha256:([0-9a-f]{64})$/i.exec(link)
  if (urn) return urn[1].toLowerCase()
  try {
    const cid = CID.parse(link)
    const digest = cid.multihash?.digest
    if (!digest || cid.multihash.code !== 0x12) return null
    return Array.from(digest)
      .map(byte => byte.toString(16).padStart(2, '0'))
      .join('')
  } catch {
    return null
  }
}

/** Digests attached to a post's image embed. */
function postBlobDigests(record: unknown): string[] {
  const value = record as {
    embed?: {images?: Array<{image?: unknown}>} | null
  } | null
  const images = value?.embed?.images
  if (!Array.isArray(images)) return []
  return [
    ...new Set(
      images.flatMap(image => {
        const digest = blobRefDigest(image?.image)
        return digest ? [digest] : []
      }),
    ),
  ]
}

/**
 * Resolve blob rows to data URLs.
 *
 * Media is served inline rather than from a public bucket: there is no Storage
 * bucket in the project, and adding one needs credentials this work did not
 * have. The trade-off (and the migration path to Storage) is written down in
 * docs/engine-coverage.md.
 */
async function blobUrlsByPath(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  paths: string[],
): Promise<Map<string, string>> {
  const unique = Array.from(new Set(paths.filter(Boolean)))
  if (!unique.length) return new Map()
  const rows = await request<BlobRow[]>(
    c,
    `/rest/v1/chapchap_blobs?select=path,content_type,bytes&path=in.(${unique
      .map(encodeURIComponent)
      .join(',')})`,
    {},
    accessToken,
  )
  return new Map((rows || []).map(row => [row.path, blobDataUrl(row)]))
}

/** Resolve blobs by owner + digest, for refs that only carry a CID. */
async function blobUrlsByDigest(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  refs: {ownerId: string; digest: string}[],
): Promise<Map<string, string>> {
  if (!refs.length) return new Map()
  const owners = Array.from(new Set(refs.map(r => r.ownerId)))
  const digests = Array.from(new Set(refs.map(r => r.digest)))
  const or = digests
    .map(digest => `path.like.*${encodeURIComponent(digest)}*`)
    .join(',')
  const rows = await request<BlobRow[]>(
    c,
    `/rest/v1/chapchap_blobs?select=path,content_type,bytes&owner_id=in.(${owners
      .map(encodeURIComponent)
      .join(',')})&or=(${or})`,
    {},
    accessToken,
  )
  const out = new Map<string, string>()
  for (const row of rows || []) {
    const digest = digests.find(d => row.path.includes(d))
    const owner = owners.find(o => row.path.startsWith(`${o}/`))
    if (!digest || !owner) continue
    out.set(`${owner}:${digest}`, blobDataUrl(row))
  }
  return out
}

type PostViewContext = {
  viewerDid: string
  likesByPost: Map<string, string>
  repostsByPost: Map<string, string>
}

async function postView(
  c: ReturnType<typeof cfg>,
  row: PostRow,
  author: ProfileRow,
  ctx: PostViewContext,
  accessToken: string,
): Promise<app.bsky.feed.defs.PostView> {
  const authorDid = didForUser(author.id)
  const stored = (row.record ?? {
    text: row.body,
    createdAt: row.created_at,
  }) as app.bsky.feed.post.Main
  /*
   * The `$type` is what makes the client recognise this as a post record: the
   * feed tuner checks `isType(app.bsky.feed.post, record)` and silently drops
   * the item when it is missing, which looks exactly like an empty feed.
   */
  const record: app.bsky.feed.post.Main = {
    ...stored,
    $type: 'app.bsky.feed.post',
  }
  const uri = `at://${authorDid}/app.bsky.feed.post/${row.id}`
  /*
   * The `$type` is `app.bsky.feed.defs#viewerState`, not the actor one: a post
   * view's `viewer` is the feed-viewer union member, and the client rejects the
   * whole response when it is wrong.
   *
   * Unreaction is `undefined`, never `null`. The lexicon types these as optional
   * AT-URI strings, so a null fails response validation and takes the entire
   * feed down with it; the app reads them with `Boolean(post.viewer?.like)`,
   * which treats both the same.
   */
  const viewer: app.bsky.feed.defs.ViewerState = {
    $type: 'app.bsky.feed.defs#viewerState' as const,
    like: ctx.likesByPost.get(row.id) as AtUriString | undefined,
    repost: ctx.repostsByPost.get(row.id) as AtUriString | undefined,
    pinned: false,
    bookmarked: false,
  }
  const [avatarByAuthor, embed] = await Promise.all([
    avatarsFor(c, accessToken, [author]),
    embedViewFor(c, accessToken, author.id, record),
  ])
  return resolvedPostView(
    row,
    author,
    ctx,
    record,
    avatarByAuthor.get(author.id),
    embed,
  )
}

function postRecordForView(row: PostRow): app.bsky.feed.post.Main {
  return {
    ...((row.record ?? {
      text: row.body,
      createdAt: row.created_at,
    }) as app.bsky.feed.post.Main),
    $type: 'app.bsky.feed.post',
  }
}

function resolvedPostView(
  row: PostRow,
  author: ProfileRow,
  ctx: PostViewContext,
  record: app.bsky.feed.post.Main,
  avatar: app.bsky.actor.defs.ProfileViewBasic['avatar'],
  embed: app.bsky.feed.defs.PostView['embed'],
): Promise<app.bsky.feed.defs.PostView> {
  const authorDid = didForUser(author.id)
  const uri = `at://${authorDid}/app.bsky.feed.post/${row.id}`
  const viewer: app.bsky.feed.defs.ViewerState = {
    $type: 'app.bsky.feed.defs#viewerState' as const,
    like: ctx.likesByPost.get(row.id) as AtUriString | undefined,
    repost: ctx.repostsByPost.get(row.id) as AtUriString | undefined,
    pinned: false,
    bookmarked: false,
  }
  return cidFor(record).then(cid => ({
    $type: 'app.bsky.feed.defs#postView' as const,
    uri: uri as AtUriString,
    cid,
    author: profileViewBasic(author, authorDid, avatar),
    record,
    embed,
    viewer,
    indexedAt: row.created_at as DatetimeString,
    likeCount: row.like_count,
    repostCount: row.repost_count,
    replyCount: row.reply_count,
  }))
}

/** Hydrate a page with a constant number of author, avatar, and image reads. */
async function postViewsFor(
  c: ReturnType<typeof cfg>,
  rows: PostRow[],
  byAuthor: Map<string, ProfileRow>,
  ctx: PostViewContext,
  accessToken: string,
): Promise<app.bsky.feed.defs.PostView[]> {
  const visible = rows.flatMap(row => {
    const author = byAuthor.get(row.author_id)
    return author ? [{row, author, record: postRecordForView(row)}] : []
  })
  if (!visible.length) return []
  const [avatars, imageUrls] = await Promise.all([
    avatarsFor(
      c,
      accessToken,
      visible.map(item => item.author),
    ),
    blobUrlsByDigest(
      c,
      accessToken,
      visible.flatMap(({author, record}) => {
        const embed = record.embed as {images?: {image?: unknown}[]} | undefined
        return (embed?.images ?? []).flatMap(image => {
          const digest = blobRefDigest(image.image)
          return digest ? [{ownerId: author.id, digest}] : []
        })
      }),
    ),
  ])
  return Promise.all(
    visible.map(({row, author, record}) => {
      const raw = record.embed as
        | {
            $type?: string
            images?: {
              image?: unknown
              alt?: string
              aspectRatio?: {width: number; height: number}
            }[]
          }
        | undefined
      let embed: app.bsky.feed.defs.PostView['embed']
      if (raw?.$type === 'app.bsky.embed.images' && raw.images?.length) {
        const images = raw.images.flatMap(image => {
          const digest = blobRefDigest(image.image)
          const url = digest
            ? imageUrls.get(`${author.id}:${digest}`)
            : undefined
          return url
            ? [
                {
                  $type: 'app.bsky.embed.images#viewImage' as const,
                  thumb: url as app.bsky.embed.images.ViewImage['thumb'],
                  fullsize: url as app.bsky.embed.images.ViewImage['fullsize'],
                  alt: image.alt ?? '',
                  ...(image.aspectRatio
                    ? {aspectRatio: image.aspectRatio}
                    : {}),
                },
              ]
            : []
        })
        if (images.length) embed = {$type: 'app.bsky.embed.images#view', images}
      }
      return resolvedPostView(
        row,
        author,
        ctx,
        record,
        avatars.get(author.id),
        embed,
      )
    }),
  )
}

/**
 * Turn a stored post record's image embed into a `PostView` embed the feed can
 * render. The record keeps the lexicon blob refs (CIDs); the bytes live in
 * `chapchap_blobs` and come back as `data:` URLs, which is why no CDN or
 * Storage bucket is involved.
 */
async function embedViewFor(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  authorId: string,
  record: app.bsky.feed.post.Main,
): Promise<app.bsky.feed.defs.PostView['embed']> {
  const embed = (record.embed ?? null) as {
    $type?: string
    images?: {
      image?: unknown
      alt?: string
      aspectRatio?: {width: number; height: number}
    }[]
  } | null
  if (
    !embed ||
    embed.$type !== 'app.bsky.embed.images' ||
    !embed.images?.length
  ) {
    return undefined
  }
  const digests = embed.images
    .map(image => blobRefDigest(image.image))
    .filter((digest): digest is string => Boolean(digest))
  const urls = await blobUrlsByDigest(
    c,
    accessToken,
    digests.map(digest => ({ownerId: authorId, digest})),
  )
  const images: app.bsky.embed.images.ViewImage[] = embed.images.flatMap(
    image => {
      const digest = blobRefDigest(image.image)
      const url = digest ? urls.get(`${authorId}:${digest}`) : undefined
      // A blob that is gone (or not readable by this viewer) is dropped rather
      // than rendered as a broken image box.
      if (!url) return []
      return [
        {
          $type: 'app.bsky.embed.images#viewImage' as const,
          thumb: url as app.bsky.embed.images.ViewImage['thumb'],
          fullsize: url as app.bsky.embed.images.ViewImage['fullsize'],
          alt: image.alt ?? '',
          ...(image.aspectRatio ? {aspectRatio: image.aspectRatio} : {}),
        },
      ]
    },
  )
  if (!images.length) return undefined
  return {
    $type: 'app.bsky.embed.images#view',
    images,
  }
}

function notificationUriFor(row: NotificationRow, actorDid: string): string {
  if (
    row.post_id &&
    (row.kind === 'reply' || row.kind === 'mention' || row.kind === 'quote')
  ) {
    return `at://${actorDid}/app.bsky.feed.post/${row.post_id}`
  }
  const collection =
    row.kind === 'like'
      ? 'app.bsky.feed.like'
      : row.kind === 'repost'
        ? 'app.bsky.feed.repost'
        : 'app.bsky.graph.follow'
  return `at://${actorDid}/${collection}/${row.id}`
}

function postRecordFor(post: PostRow): app.bsky.feed.post.Main {
  const stored =
    post.record &&
    typeof post.record === 'object' &&
    !Array.isArray(post.record)
      ? (post.record as Record<string, unknown>)
      : {
          text: post.text ?? post.body,
          createdAt: post.created_at,
        }
  return {...stored, $type: 'app.bsky.feed.post'} as app.bsky.feed.post.Main
}

function isValidNotificationRecord(
  kind: NotificationKind,
  record: Record<string, unknown>,
): boolean {
  try {
    switch (kind) {
      case 'like':
        app.bsky.feed.like.$validate(record)
        return true
      case 'repost':
        app.bsky.feed.repost.$validate(record)
        return true
      case 'follow':
        app.bsky.graph.follow.$validate(record)
        return true
      case 'reply':
      case 'mention':
      case 'quote':
        app.bsky.feed.post.$validate(record)
        return true
    }
  } catch {
    return false
  }
}

async function notificationRecordFor({
  row,
  post,
  recipientDid,
  targetPost,
}: {
  row: NotificationRow
  post?: PostRow
  recipientDid: string
  targetPost?: PostRow
}): Promise<Record<string, unknown>> {
  const recordType =
    row.kind === 'like'
      ? 'app.bsky.feed.like'
      : row.kind === 'repost'
        ? 'app.bsky.feed.repost'
        : row.kind === 'follow'
          ? 'app.bsky.graph.follow'
          : 'app.bsky.feed.post'
  if (
    row.record &&
    typeof row.record === 'object' &&
    !Array.isArray(row.record)
  ) {
    return {
      ...(row.record as Record<string, unknown>),
      $type: (row.record as Record<string, unknown>).$type ?? recordType,
    }
  }
  if (
    post &&
    (row.kind === 'reply' || row.kind === 'mention' || row.kind === 'quote')
  ) {
    return postRecordFor(post)
  }
  if (row.kind === 'like' || row.kind === 'repost') {
    const record: Record<string, unknown> = {
      $type: recordType,
      createdAt: row.created_at,
    }
    if (targetPost) {
      record.subject = {
        uri: `at://${didForUser(targetPost.author_id)}/app.bsky.feed.post/${targetPost.id}`,
        cid: await cidFor(postRecordFor(targetPost)),
      }
    }
    return record
  }
  if (row.kind === 'follow') {
    return {
      $type: recordType,
      subject: recipientDid,
      createdAt: row.created_at,
    }
  }
  return {$type: recordType, createdAt: row.created_at}
}

function latestReadAt(rows: NotificationRow[]): DatetimeString | undefined {
  let latest: DatetimeString | undefined
  for (const row of rows) {
    if (
      row.read_at &&
      (!latest || Date.parse(row.read_at) > Date.parse(latest))
    ) {
      latest = row.read_at as DatetimeString
    }
  }
  return latest
}

type ChatMessageView =
  | (chat.bsky.convo.defs.MessageView & {
      $type: 'chat.bsky.convo.defs#messageView'
    })
  | (chat.bsky.convo.defs.DeletedMessageView & {
      $type: 'chat.bsky.convo.defs#deletedMessageView'
    })

type ChatRecordEmbedView = {
  $type: 'app.bsky.embed.record#view'
  record:
    | (app.bsky.embed.record.ViewRecord & {
        $type: 'app.bsky.embed.record#viewRecord'
      })
    | (app.bsky.embed.record.ViewNotFound & {
        $type: 'app.bsky.embed.record#viewNotFound'
      })
}

type ChatLogRow = {
  user_id: string
  rev: string | number
  convo_id: string
  event_type: string
  message_id: string | null
  actor_id: string | null
  value: string | null
  created_at: string
}

function formatChatRev(value: string | number | bigint): string {
  return BigInt(value).toString().padStart(20, '0')
}

function parseChatRev(value: string | undefined): string | undefined {
  if (!value || !/^\d{1,20}$/.test(value)) return undefined
  try {
    return BigInt(value).toString()
  } catch {
    return undefined
  }
}

function boundedChatLimit(value: number | undefined, fallback = 50) {
  if (!Number.isFinite(value)) return fallback
  return Math.max(1, Math.min(100, Math.floor(value ?? fallback)))
}

async function chatProfileViewsFor(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  rows: ProfileRow[],
): Promise<Map<string, chat.bsky.actor.defs.ProfileViewBasic>> {
  if (!rows.length) return new Map()
  const [avatars, declarations] = await Promise.all([
    avatarsFor(c, accessToken, rows),
    chatDeclarationsFor(
      c,
      accessToken,
      rows.map(row => row.id),
    ),
  ])
  return new Map(
    rows.map(row => [
      row.id,
      {
        ...profileViewBasic(
          row,
          didForUser(row.id),
          avatars.get(row.id),
          declarations.get(row.id),
        ),
        $type: 'chat.bsky.actor.defs#profileViewBasic' as const,
        kind: {
          $type: 'chat.bsky.actor.defs#directConvoMember' as const,
        },
        createdAt: row.created_at as DatetimeString,
        chatDisabled: false,
      },
    ]),
  )
}

async function chatEmbedViewsFor(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  messageRows: ChatMessageRow[],
): Promise<Map<string, ChatRecordEmbedView>> {
  const refs = messageRows.flatMap(row => {
    const embed = row.embed as
      {$type?: string; record?: {uri?: string; cid?: string}} | null | undefined
    if (embed?.$type !== 'app.bsky.embed.record' || !embed.record?.uri)
      return []
    return [{messageId: row.id, uri: embed.record.uri}]
  })
  if (!refs.length) return new Map()
  const postIds = Array.from(
    new Set(
      refs
        .map(ref => postIdFromUri(ref.uri))
        .filter((id): id is string => Boolean(id)),
    ),
  )
  const posts = postIds.length
    ? (await request<PostRow[]>(
        c,
        `/rest/v1/chapchap_posts?select=*&id=in.(${postIds.map(encodeURIComponent).join(',')})`,
        {},
        accessToken,
      )) || []
    : []
  const postById = new Map(posts.map(post => [post.id, post]))
  const authors = await profilesByIds(
    c,
    accessToken,
    Array.from(new Set(posts.map(post => post.author_id))),
  )
  const authorById = new Map(authors.map(author => [author.id, author]))
  const [authorAvatars, authorDeclarations] = await Promise.all([
    avatarsFor(c, accessToken, authors),
    chatDeclarationsFor(
      c,
      accessToken,
      authors.map(author => author.id),
    ),
  ])
  const authorViews = new Map(
    authors.map(author => [
      author.id,
      profileViewBasic(
        author,
        didForUser(author.id),
        authorAvatars.get(author.id),
        authorDeclarations.get(author.id),
      ),
    ]),
  )
  const out = new Map<string, ChatRecordEmbedView>()

  for (const ref of refs) {
    const postId = postIdFromUri(ref.uri)
    const post = postId ? postById.get(postId) : undefined
    const author = post ? authorById.get(post.author_id) : undefined
    const match = ref.uri.match(
      /^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([^/]+)$/,
    )
    if (!post || !author || !match || match[1] !== didForUser(author.id)) {
      if (match) {
        out.set(ref.messageId, {
          $type: 'app.bsky.embed.record#view',
          record: {
            $type: 'app.bsky.embed.record#viewNotFound',
            uri: ref.uri as AtUriString,
            notFound: true,
          },
        })
      }
      continue
    }
    const record = postRecordFor(post)
    const viewRecord: app.bsky.embed.record.ViewRecord & {
      $type: 'app.bsky.embed.record#viewRecord'
    } = {
      $type: 'app.bsky.embed.record#viewRecord',
      uri: ref.uri as AtUriString,
      cid: await cidFor(record),
      value: record as unknown as app.bsky.embed.record.ViewRecord['value'],
      author: authorViews.get(author.id)!,
      indexedAt: post.created_at as DatetimeString,
      likeCount: post.like_count,
      repostCount: post.repost_count,
      replyCount: post.reply_count,
    }
    out.set(ref.messageId, {
      $type: 'app.bsky.embed.record#view',
      record: viewRecord,
    })
  }
  return out
}

async function chatMessageViewsFor(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  viewerId: string,
  messageRows: ChatMessageRow[],
): Promise<{
  views: Map<string, ChatMessageView>
  relatedProfiles: chat.bsky.actor.defs.ProfileViewBasic[]
}> {
  if (!messageRows.length) return {views: new Map(), relatedProfiles: []}
  const rowsById = new Map(messageRows.map(row => [row.id, row]))
  const replyIds = Array.from(
    new Set(
      messageRows
        .map(row => row.reply_to_id)
        .filter((id): id is string => Boolean(id)),
    ),
  )
  if (replyIds.length) {
    const parents = await request<ChatMessageRow[]>(
      c,
      `/rest/v1/chapchap_chat_messages?select=*&id=in.(${replyIds.map(encodeURIComponent).join(',')})`,
      {},
      accessToken,
    )
    for (const parent of parents || []) rowsById.set(parent.id, parent)
  }
  const allRows = Array.from(rowsById.values())
  const ids = allRows.map(row => row.id)
  const [hiddenRows, reactions, embedViews] = await Promise.all([
    request<ChatHiddenRow[]>(
      c,
      `/rest/v1/chapchap_chat_message_hidden?select=message_id&user_id=eq.${encodeURIComponent(viewerId)}&message_id=in.(${ids.map(encodeURIComponent).join(',')})`,
      {},
      accessToken,
    ),
    request<ChatReactionRow[]>(
      c,
      `/rest/v1/chapchap_chat_reactions?select=*&message_id=in.(${ids.map(encodeURIComponent).join(',')})&order=created_at.asc`,
      {},
      accessToken,
    ),
    chatEmbedViewsFor(c, accessToken, allRows),
  ])
  const reactionRows = reactions || []
  const involvedIds = Array.from(
    new Set([
      ...allRows.map(row => row.sender_id),
      ...reactionRows.map(reaction => reaction.user_id),
    ]),
  )
  const profileRows = await profilesByIds(c, accessToken, involvedIds)
  const profileViews = await chatProfileViewsFor(c, accessToken, profileRows)
  const profileViewById = new Map(
    profileRows.map(row => [row.id, profileViews.get(row.id)!]),
  )
  const hiddenIds = new Set((hiddenRows || []).map(row => row.message_id))
  const out = new Map<string, ChatMessageView>()

  const build = (
    row: ChatMessageRow,
    includeReply: boolean,
  ): ChatMessageView => {
    const senderDid = didForUser(row.sender_id)
    if (hiddenIds.has(row.id)) {
      return {
        $type: 'chat.bsky.convo.defs#deletedMessageView',
        id: row.id,
        rev: formatChatRev(row.rev),
        sender: {did: senderDid},
        sentAt: row.sent_at as DatetimeString,
      }
    }
    const reactionsForMessage = reactionRows.flatMap(reaction => {
      const sender = profileViewById.get(reaction.user_id)
      if (reaction.message_id !== row.id || !sender) return []
      return [
        {
          $type: 'chat.bsky.convo.defs#reactionView' as const,
          value: reaction.value,
          sender: {did: sender.did},
          createdAt: reaction.created_at as DatetimeString,
        },
      ]
    })
    const view: chat.bsky.convo.defs.MessageView & {
      $type: 'chat.bsky.convo.defs#messageView'
    } = {
      $type: 'chat.bsky.convo.defs#messageView',
      id: row.id,
      rev: formatChatRev(row.rev),
      text: row.text,
      embed: embedViews.get(row.id),
      facets: Array.isArray(row.facets)
        ? (row.facets as chat.bsky.convo.defs.MessageView['facets'])
        : undefined,
      sender: {did: senderDid},
      sentAt: row.sent_at as DatetimeString,
      reactions: reactionsForMessage,
    }
    if (includeReply && row.reply_to_id) {
      const parent = rowsById.get(row.reply_to_id)
      if (parent) view.replyTo = build(parent, false)
    }
    return view
  }

  for (const row of messageRows) out.set(row.id, build(row, true))
  return {
    views: out,
    relatedProfiles: Array.from(profileViewById.values()),
  }
}

async function chatConvoViewsFor(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  viewerId: string,
  convos: ChatConvoRow[],
): Promise<chat.bsky.convo.defs.ConvoView[]> {
  if (!convos.length) return []
  const convoIds = convos.map(convo => convo.id)
  const members =
    (await request<ChatMemberRow[]>(
      c,
      `/rest/v1/chapchap_chat_members?select=*&convo_id=in.(${convoIds.map(encodeURIComponent).join(',')})&order=user_id.asc`,
      {},
      accessToken,
    )) || []
  const profileRows = await profilesByIds(
    c,
    accessToken,
    members.map(member => member.user_id),
  )
  const profileViews = await chatProfileViewsFor(c, accessToken, profileRows)
  const lastMessageIds = convos
    .map(convo => convo.last_message_id)
    .filter((id): id is string => Boolean(id))
  const messages = lastMessageIds.length
    ? (await request<ChatMessageRow[]>(
        c,
        `/rest/v1/chapchap_chat_messages?select=*&id=in.(${lastMessageIds.map(encodeURIComponent).join(',')})`,
        {},
        accessToken,
      )) || []
    : []
  const messageViews = await chatMessageViewsFor(
    c,
    accessToken,
    viewerId,
    messages,
  )
  const messagesById = new Map(messages.map(message => [message.id, message]))
  const membersByConvo = new Map<string, ChatMemberRow[]>()
  for (const member of members) {
    const list = membersByConvo.get(member.convo_id) ?? []
    list.push(member)
    membersByConvo.set(member.convo_id, list)
  }
  return convos.flatMap(convo => {
    const convoMembers = membersByConvo.get(convo.id) ?? []
    const viewerMember = convoMembers.find(
      member => member.user_id === viewerId,
    )
    if (!viewerMember) return []
    const lastMessage = convo.last_message_id
      ? messageViews.views.get(convo.last_message_id)
      : undefined
    // Keep a direct convo view valid even if a referenced row was removed by a
    // cascading account deletion between the two reads.
    const membersView = convoMembers.flatMap(member => {
      const profile = profileViews.get(member.user_id)
      return profile ? [profile] : []
    })
    if (!membersView.some(member => member.did === didForUser(viewerId)))
      return []
    return [
      {
        $type: 'chat.bsky.convo.defs#convoView' as const,
        id: convo.id,
        rev: formatChatRev(convo.rev),
        kind: {$type: 'chat.bsky.convo.defs#directConvo' as const},
        muted: viewerMember.muted,
        status: viewerMember.status,
        members: membersView,
        lastMessage:
          lastMessage && messagesById.has(convo.last_message_id ?? '')
            ? lastMessage
            : undefined,
        unreadCount: viewerMember.unread_count,
      },
    ]
  })
}

async function chatConvoRowForUser(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  convoId: string,
): Promise<ChatConvoRow> {
  const rows = await request<ChatConvoRow[]>(
    c,
    `/rest/v1/chapchap_chat_convos?select=*&id=eq.${encodeURIComponent(convoId)}&limit=1`,
    {},
    accessToken,
  )
  if (!rows?.[0]) throw new Error('CHAPCHAP_CHAT_INVALID_CONVO')
  return rows[0]
}

async function buildChatMessageForId(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  viewerId: string,
  messageId: string,
): Promise<ChatMessageView> {
  const rows = await request<ChatMessageRow[]>(
    c,
    `/rest/v1/chapchap_chat_messages?select=*&id=eq.${encodeURIComponent(messageId)}&limit=1`,
    {},
    accessToken,
  )
  const row = rows?.[0]
  if (!row) throw new Error('CHAPCHAP_CHAT_INVALID_CONVO')
  const result = await chatMessageViewsFor(c, accessToken, viewerId, [row])
  return result.views.get(row.id)!
}

/** A committed send can be acknowledged even if optional view enrichment fails. */
function committedChatMessageView(
  messageId: string,
  rev: string | number,
  sentAt: string,
  senderId: string,
  message: chat.bsky.convo.defs.MessageInput,
): chat.bsky.convo.defs.MessageView {
  return {
    $type: 'chat.bsky.convo.defs#messageView',
    id: messageId,
    rev: formatChatRev(rev),
    text: message.text,
    facets: message.facets,
    sender: {did: didForUser(senderId)},
    sentAt: sentAt as DatetimeString,
  }
}

async function chatLogsFor(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  viewerId: string,
  rows: ChatLogRow[],
): Promise<chat.bsky.convo.getLog.$OutputBody['logs']> {
  const messageIds = Array.from(
    new Set(
      rows.map(row => row.message_id).filter((id): id is string => Boolean(id)),
    ),
  )
  const messages = messageIds.length
    ? (await request<ChatMessageRow[]>(
        c,
        `/rest/v1/chapchap_chat_messages?select=*&id=in.(${messageIds.map(encodeURIComponent).join(',')})`,
        {},
        accessToken,
      )) || []
    : []
  const messageViews = await chatMessageViewsFor(
    c,
    accessToken,
    viewerId,
    messages,
  )
  const actors = Array.from(
    new Set(
      rows.map(row => row.actor_id).filter((id): id is string => Boolean(id)),
    ),
  )
  const actorRows = await profilesByIds(c, accessToken, actors)
  const actorViews = await chatProfileViewsFor(c, accessToken, actorRows)
  const actorById = new Map(
    actorRows.map(row => [row.id, actorViews.get(row.id)!]),
  )
  const relatedProfilesByDid = new Map(
    messageViews.relatedProfiles.map(profile => [profile.did, profile]),
  )
  for (const profile of actorViews.values()) {
    relatedProfilesByDid.set(profile.did, profile)
  }
  const relatedProfiles = Array.from(relatedProfilesByDid.values())

  return rows.flatMap(row => {
    const rev = formatChatRev(row.rev)
    const common = {rev, convoId: row.convo_id}
    const message = row.message_id
      ? messageViews.views.get(row.message_id)
      : undefined
    const actor = row.actor_id ? actorById.get(row.actor_id) : undefined
    switch (row.event_type) {
      case 'begin':
        return [
          {
            $type: 'chat.bsky.convo.defs#logBeginConvo',
            ...common,
          } as chat.bsky.convo.getLog.$OutputBody['logs'][number],
        ]
      case 'accept':
        return [
          {
            $type: 'chat.bsky.convo.defs#logAcceptConvo',
            ...common,
          } as chat.bsky.convo.getLog.$OutputBody['logs'][number],
        ]
      case 'leave':
        return [
          {
            $type: 'chat.bsky.convo.defs#logLeaveConvo',
            ...common,
          } as chat.bsky.convo.getLog.$OutputBody['logs'][number],
        ]
      case 'mute':
        return [
          {
            $type: 'chat.bsky.convo.defs#logMuteConvo',
            ...common,
          } as chat.bsky.convo.getLog.$OutputBody['logs'][number],
        ]
      case 'unmute':
        return [
          {
            $type: 'chat.bsky.convo.defs#logUnmuteConvo',
            ...common,
          } as chat.bsky.convo.getLog.$OutputBody['logs'][number],
        ]
      case 'create_message':
        if (!message) return []
        return [
          {
            $type: 'chat.bsky.convo.defs#logCreateMessage',
            ...common,
            message,
            relatedProfiles,
          } as chat.bsky.convo.getLog.$OutputBody['logs'][number],
        ]
      case 'delete_message':
        if (!message) return []
        return [
          {
            $type: 'chat.bsky.convo.defs#logDeleteMessage',
            ...common,
            message,
          } as chat.bsky.convo.getLog.$OutputBody['logs'][number],
        ]
      case 'read':
        if (!message) return []
        return [
          {
            $type: 'chat.bsky.convo.defs#logReadConvo',
            ...common,
            message,
          } as chat.bsky.convo.getLog.$OutputBody['logs'][number],
        ]
      case 'add_reaction':
      case 'remove_reaction': {
        if (!message || !row.actor_id || !row.value) return []
        const reaction = {
          $type: 'chat.bsky.convo.defs#reactionView' as const,
          value: row.value,
          sender: {did: didForUser(row.actor_id)},
          createdAt: row.created_at as DatetimeString,
        }
        const base = {
          ...common,
          message,
          reaction,
          relatedProfiles,
        }
        return [
          {
            $type:
              row.event_type === 'add_reaction'
                ? 'chat.bsky.convo.defs#logAddReaction'
                : 'chat.bsky.convo.defs#logRemoveReaction',
            ...base,
          } as chat.bsky.convo.getLog.$OutputBody['logs'][number],
        ]
      }
      default:
        return []
    }
  })
}

async function resolveDirectTarget(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  members: string[],
): Promise<{viewer: Viewer; target: ProfileRow}> {
  const {rows, viewer} = await networkProfiles(c, accessToken)
  if (!viewer.profile) throw new Error(GUEST_READ_ONLY_MESSAGE)
  const selfDid = didForUser(viewer.profile.id)
  if (!Array.isArray(members) || members.length < 1 || members.length > 2) {
    throw new Error('CHAPCHAP_CHAT_RECIPIENT_NOT_FOUND')
  }
  const targets = members.filter(member => member !== selfDid)
  if (
    targets.length !== 1 ||
    (members.length === 2 &&
      members.filter(member => member === selfDid).length !== 1)
  ) {
    throw new Error('CHAPCHAP_CHAT_RECIPIENT_NOT_FOUND')
  }
  const target = resolveActor(targets[0], rows)
  if (!target || target.school_id !== viewer.profile.school_id) {
    throw new Error('CHAPCHAP_CHAT_RECIPIENT_NOT_FOUND')
  }
  return {viewer, target}
}

async function chatConvoViewForUser(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  viewerId: string,
  convoId: string,
): Promise<chat.bsky.convo.defs.ConvoView> {
  const row = await chatConvoRowForUser(c, accessToken, convoId)
  const views = await chatConvoViewsFor(c, accessToken, viewerId, [row])
  if (!views[0]) throw new Error('CHAPCHAP_CHAT_INVALID_CONVO')
  return views[0]
}

function isChatClientMessageId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  )
}

function validateChatMessage(
  message: unknown,
): chat.bsky.convo.defs.MessageInput {
  try {
    const value = chat.bsky.convo.defs.messageInput.$validate(message)
    if (
      value.embed &&
      (value.embed as {$type?: string}).$type !== 'app.bsky.embed.record'
    ) {
      throw new Error('unsupported direct-chat embed')
    }
    return value
  } catch {
    throw new Error('CHAPCHAP_CHAT_INVALID_REQUEST')
  }
}

function validateChatDeclaration(
  record: unknown,
): chat.bsky.actor.declaration.Main {
  const stored =
    record && typeof record === 'object' && !Array.isArray(record)
      ? (record as Record<string, unknown>)
      : {}
  try {
    return chat.bsky.actor.declaration.$validate({
      ...stored,
      $type: 'chat.bsky.actor.declaration',
    })
  } catch {
    throw new Error('CHAPCHAP_CHAT_INVALID_REQUEST')
  }
}

function validateBlockRecord(
  record: unknown,
  now: DatetimeString,
): app.bsky.graph.block.Main {
  const stored =
    record && typeof record === 'object' && !Array.isArray(record)
      ? (record as Record<string, unknown>)
      : {}
  try {
    return app.bsky.graph.block.$validate({
      ...stored,
      $type: 'app.bsky.graph.block',
      createdAt: stored.createdAt ?? now,
    })
  } catch {
    throw new Error('CHAPCHAP_CHAT_INVALID_REQUEST')
  }
}

async function listChatConvosForUser(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  {
    limit = 50,
    cursor,
    status,
    readState,
    kind,
    lockStatus,
  }: {
    limit?: number
    cursor?: string
    status?: string
    readState?: string
    kind?: string
    lockStatus?: string
  },
): Promise<{
  convos: chat.bsky.convo.defs.ConvoView[]
  cursor?: string
}> {
  const viewer = await profileForUser(c, accessToken)
  if (kind === 'group' || (lockStatus && lockStatus !== 'unlocked')) {
    return {convos: [], cursor: undefined}
  }
  if (status && status !== 'request' && status !== 'accepted') {
    throw new Error('CHAPCHAP_CHAT_INVALID_REQUEST')
  }
  if (readState && readState !== 'unread') {
    throw new Error('CHAPCHAP_CHAT_INVALID_REQUEST')
  }
  const pageLimit = boundedChatLimit(limit)
  const cursorRev = cursor ? parseChatRev(cursor) : undefined
  if (cursor && !cursorRev) throw new Error('CHAPCHAP_CHAT_INVALID_REQUEST')
  let query =
    `/rest/v1/chapchap_chat_members?select=convo_id,last_activity_rev` +
    `&user_id=eq.${encodeURIComponent(viewer.id)}&left_at=is.null`
  if (status) query += `&status=eq.${encodeURIComponent(status)}`
  if (readState === 'unread') query += '&unread_count=gt.0'
  if (cursorRev) query += `&last_activity_rev=lt.${cursorRev}`
  query += `&order=last_activity_rev.desc&limit=${pageLimit + 1}`
  const rows =
    (await request<Pick<ChatMemberRow, 'convo_id' | 'last_activity_rev'>[]>(
      c,
      query,
      {},
      accessToken,
    )) || []
  const hasMore = rows.length > pageLimit
  const page = rows.slice(0, pageLimit)
  const ids = page.map(row => row.convo_id)
  if (!ids.length) return {convos: [], cursor: undefined}
  const convos =
    (await request<ChatConvoRow[]>(
      c,
      `/rest/v1/chapchap_chat_convos?select=*&id=in.(${ids.map(encodeURIComponent).join(',')})`,
      {},
      accessToken,
    )) || []
  return {
    convos: await chatConvoViewsFor(c, accessToken, viewer.id, convos),
    cursor:
      hasMore && page.length
        ? formatChatRev(page[page.length - 1].last_activity_rev)
        : undefined,
  }
}

export function createChapchapData(
  url: string,
  anonKey: string,
  fetch?: typeof globalThis.fetch,
  refreshAccessToken?: (accessToken: string) => Promise<string>,
) {
  const c = cfg(url, anonKey, fetch, refreshAccessToken)

  const engine = {
    c,

    /** Return the account's direct-chat capability; group chat is disabled. */
    async getChatStatus(accessToken: string) {
      const viewer = await viewerFor(c, accessToken)
      return {
        chatDisabled: !viewer.profile,
        canCreateGroups: false,
        groupMemberLimit: 0,
      }
    },

    async getConvo({convoId}: {convoId: string}, accessToken: string) {
      const viewer = await profileForUser(c, accessToken)
      return {
        convo: await chatConvoViewForUser(c, accessToken, viewer.id, convoId),
      }
    },

    async getConvoForMembers(
      {members}: {members: string[]},
      accessToken: string,
    ) {
      const {viewer, target} = await resolveDirectTarget(
        c,
        accessToken,
        members,
      )
      const convoId = await request<string>(
        c,
        '/rest/v1/rpc/chapchap_chat_start_direct',
        {
          method: 'POST',
          body: JSON.stringify({p_other: target.id}),
        },
        accessToken,
      )
      if (typeof convoId !== 'string' || !convoId) {
        throw new Error('CHAPCHAP_CHAT_INVALID_CONVO')
      }
      return {
        convo: await chatConvoViewForUser(
          c,
          accessToken,
          viewer.profile!.id,
          convoId,
        ),
      }
    },

    async getConvoAvailability(
      {members}: {members: string[]},
      accessToken: string,
    ) {
      const {viewer, target} = await resolveDirectTarget(
        c,
        accessToken,
        members,
      )
      const [memberA, memberB] = [viewer.profile!.id, target.id].sort()
      const existing = await request<ChatConvoRow[]>(
        c,
        `/rest/v1/chapchap_chat_convos?select=*&member_a=eq.${encodeURIComponent(memberA)}&member_b=eq.${encodeURIComponent(memberB)}&limit=1`,
        {},
        accessToken,
      )
      if (existing?.[0]) {
        const views = await chatConvoViewsFor(
          c,
          accessToken,
          viewer.profile!.id,
          existing,
        )
        if (views[0]) return {convo: views[0], canChat: true}
      }
      const result = await request<string>(
        c,
        '/rest/v1/rpc/chapchap_chat_check_direct',
        {
          method: 'POST',
          body: JSON.stringify({p_other: target.id}),
        },
        accessToken,
      )
      return {canChat: result === 'ok'}
    },

    async listConvos(
      params: {
        limit?: number
        cursor?: string
        status?: string
        readState?: string
        kind?: string
        lockStatus?: string
      },
      accessToken: string,
    ) {
      return listChatConvosForUser(c, accessToken, params)
    },

    async listConvoRequests(
      {limit, cursor}: {limit?: number; cursor?: string},
      accessToken: string,
    ) {
      const page = await listChatConvosForUser(c, accessToken, {
        limit,
        cursor,
        status: 'request',
      })
      return {requests: page.convos, cursor: page.cursor}
    },

    async getUnreadCounts(accessToken: string) {
      await profileForUser(c, accessToken)
      return request<{
        unreadRequestConvos: number
        unreadAcceptedConvos: number
      }>(
        c,
        '/rest/v1/rpc/chapchap_chat_unread_counts',
        {method: 'POST', body: '{}'},
        accessToken,
      )
    },

    async getConvoMembers(
      {
        convoId,
        limit = 50,
        cursor,
      }: {convoId: string; limit?: number; cursor?: string},
      accessToken: string,
    ) {
      const viewer = await profileForUser(c, accessToken)
      await chatConvoRowForUser(c, accessToken, convoId)
      const pageLimit = boundedChatLimit(limit)
      let query =
        `/rest/v1/chapchap_chat_members?select=*&convo_id=eq.${encodeURIComponent(convoId)}` +
        '&order=user_id.asc'
      if (cursor) query += `&user_id=gt.${encodeURIComponent(cursor)}`
      query += `&limit=${pageLimit + 1}`
      const rows =
        (await request<ChatMemberRow[]>(c, query, {}, accessToken)) || []
      const hasMore = rows.length > pageLimit
      const page = rows.slice(0, pageLimit)
      const profiles = await profilesByIds(
        c,
        accessToken,
        page.map(member => member.user_id),
      )
      const views = await chatProfileViewsFor(c, accessToken, profiles)
      return {
        members: page.flatMap(member => {
          const profile = views.get(member.user_id)
          return profile ? [profile] : []
        }),
        cursor:
          hasMore && page.length ? page[page.length - 1].user_id : undefined,
      }
    },

    async getMessages(
      {
        convoId,
        limit = 50,
        cursor,
      }: {convoId: string; limit?: number; cursor?: string},
      accessToken: string,
    ) {
      const viewer = await profileForUser(c, accessToken)
      await chatConvoRowForUser(c, accessToken, convoId)
      const pageLimit = boundedChatLimit(limit)
      const cursorRev = cursor ? parseChatRev(cursor) : undefined
      if (cursor && !cursorRev) throw new Error('CHAPCHAP_CHAT_INVALID_REQUEST')
      let query =
        `/rest/v1/chapchap_chat_messages?select=*&convo_id=eq.${encodeURIComponent(convoId)}` +
        '&order=rev.desc'
      if (cursorRev) query += `&rev=lt.${cursorRev}`
      query += `&limit=${pageLimit + 1}`
      const rows =
        (await request<ChatMessageRow[]>(c, query, {}, accessToken)) || []
      const hasMore = rows.length > pageLimit
      const page = rows.slice(0, pageLimit)
      const result = await chatMessageViewsFor(c, accessToken, viewer.id, page)
      return {
        messages: page.flatMap(row => {
          const message = result.views.get(row.id)
          return message ? [message] : []
        }),
        relatedProfiles: result.relatedProfiles,
        cursor:
          hasMore && page.length
            ? formatChatRev(page[page.length - 1].rev)
            : undefined,
      }
    },

    async sendMessage(
      {
        convoId,
        message,
        clientMessageId,
      }: {
        convoId: string
        message: chat.bsky.convo.defs.MessageInput
        clientMessageId?: string
      },
      accessToken: string,
    ) {
      const viewer = await profileForUser(c, accessToken)
      const validMessage = validateChatMessage(message)
      if (
        clientMessageId !== undefined &&
        !isChatClientMessageId(clientMessageId)
      ) {
        throw new Error('CHAPCHAP_CHAT_INVALID_REQUEST')
      }
      const sent = await request<
        {message_id: string; rev: string | number; sent_at: string}[]
      >(
        c,
        clientMessageId
          ? '/rest/v1/rpc/chapchap_chat_send_message_idempotent'
          : '/rest/v1/rpc/chapchap_chat_send_message',
        {
          method: 'POST',
          body: JSON.stringify({
            p_convo_id: convoId,
            p_message: validMessage,
            ...(clientMessageId ? {p_client_id: clientMessageId} : {}),
          }),
        },
        accessToken,
      )
      const result = sent?.[0]
      if (!result?.message_id) throw new Error('CHAPCHAP_CHAT_INVALID_CONVO')
      try {
        const view = await buildChatMessageForId(
          c,
          accessToken,
          viewer.id,
          result.message_id,
        )
        if (view?.$type === 'chat.bsky.convo.defs#messageView') return view
      } catch (error) {
        logger.warn('ChapChap committed message view enrichment failed', {
          messageId: result.message_id,
          code: error instanceof ChapchapRequestError ? error.code : null,
          status: error instanceof ChapchapRequestError ? error.status : null,
        })
      }
      return committedChatMessageView(
        result.message_id,
        result.rev,
        result.sent_at,
        viewer.id,
        validMessage,
      )
    },

    async sendMessageBatch(
      {
        items,
      }: {
        items: {
          convoId: string
          message: chat.bsky.convo.defs.MessageInput
          clientMessageId?: string
        }[]
      },
      accessToken: string,
    ) {
      const viewer = await profileForUser(c, accessToken)
      if (!Array.isArray(items) || items.length > 100) {
        throw new Error('CHAPCHAP_CHAT_INVALID_REQUEST')
      }
      const withIds = items.some(item => item.clientMessageId !== undefined)
      if (
        withIds &&
        items.some(item => !isChatClientMessageId(item.clientMessageId))
      ) {
        throw new Error('CHAPCHAP_CHAT_INVALID_REQUEST')
      }
      const validItems = items.map(item => ({
        convoId: item.convoId,
        message: validateChatMessage(item.message),
        ...(withIds ? {clientMessageId: item.clientMessageId} : {}),
      }))
      const sent = await request<
        {
          convoId: string
          messageId: string
          rev: string | number
          sentAt: string
        }[]
      >(
        c,
        withIds
          ? '/rest/v1/rpc/chapchap_chat_send_message_batch_idempotent'
          : '/rest/v1/rpc/chapchap_chat_send_message_batch',
        {method: 'POST', body: JSON.stringify({p_items: validItems})},
        accessToken,
      )
      if (!sent?.length) return {items: []}
      const ids = sent.map(item => item.messageId)
      let views = new Map<string, ChatMessageView>()
      try {
        const rows = await request<ChatMessageRow[]>(
          c,
          `/rest/v1/chapchap_chat_messages?select=*&id=in.(${ids.map(encodeURIComponent).join(',')})`,
          {},
          accessToken,
        )
        views = (
          await chatMessageViewsFor(c, accessToken, viewer.id, rows || [])
        ).views
      } catch (error) {
        logger.warn('ChapChap committed batch view enrichment failed', {
          count: sent.length,
          code: error instanceof ChapchapRequestError ? error.code : null,
          status: error instanceof ChapchapRequestError ? error.status : null,
        })
      }
      return {
        items: sent.map((item, index) => {
          const view = views.get(item.messageId)
          return view?.$type === 'chat.bsky.convo.defs#messageView'
            ? view
            : committedChatMessageView(
                item.messageId,
                item.rev,
                item.sentAt,
                viewer.id,
                validItems[index].message,
              )
        }),
      }
    },

    async updateRead(
      {convoId, messageId}: {convoId: string; messageId?: string},
      accessToken: string,
    ) {
      const viewer = await profileForUser(c, accessToken)
      await request(
        c,
        '/rest/v1/rpc/chapchap_chat_update_read',
        {
          method: 'POST',
          body: JSON.stringify({
            p_convo_id: convoId,
            p_message_id: messageId ?? null,
          }),
        },
        accessToken,
      )
      return {
        convo: await chatConvoViewForUser(c, accessToken, viewer.id, convoId),
      }
    },

    async updateAllRead(
      {status}: {status?: 'request' | 'accepted'},
      accessToken: string,
    ) {
      await profileForUser(c, accessToken)
      const updatedCount = await request<number>(
        c,
        '/rest/v1/rpc/chapchap_chat_update_all_read',
        {
          method: 'POST',
          body: JSON.stringify({p_status: status ?? null}),
        },
        accessToken,
      )
      return {updatedCount: Number(updatedCount) || 0}
    },

    async acceptConvo({convoId}: {convoId: string}, accessToken: string) {
      await profileForUser(c, accessToken)
      const rev = await request<string | number | null>(
        c,
        '/rest/v1/rpc/chapchap_chat_accept_convo',
        {method: 'POST', body: JSON.stringify({p_convo_id: convoId})},
        accessToken,
      )
      return {rev: rev === null ? undefined : formatChatRev(rev)}
    },

    async muteConvo({convoId}: {convoId: string}, accessToken: string) {
      const viewer = await profileForUser(c, accessToken)
      await request(
        c,
        '/rest/v1/rpc/chapchap_chat_set_muted',
        {
          method: 'POST',
          body: JSON.stringify({p_convo_id: convoId, p_muted: true}),
        },
        accessToken,
      )
      return {
        convo: await chatConvoViewForUser(c, accessToken, viewer.id, convoId),
      }
    },

    async unmuteConvo({convoId}: {convoId: string}, accessToken: string) {
      const viewer = await profileForUser(c, accessToken)
      await request(
        c,
        '/rest/v1/rpc/chapchap_chat_set_muted',
        {
          method: 'POST',
          body: JSON.stringify({p_convo_id: convoId, p_muted: false}),
        },
        accessToken,
      )
      return {
        convo: await chatConvoViewForUser(c, accessToken, viewer.id, convoId),
      }
    },

    async leaveConvo({convoId}: {convoId: string}, accessToken: string) {
      await profileForUser(c, accessToken)
      const rev = await request<string | number>(
        c,
        '/rest/v1/rpc/chapchap_chat_leave_convo',
        {method: 'POST', body: JSON.stringify({p_convo_id: convoId})},
        accessToken,
      )
      return {rev: formatChatRev(rev), convoId}
    },

    async deleteMessageForSelf(
      {convoId, messageId}: {convoId: string; messageId: string},
      accessToken: string,
    ) {
      const viewer = await profileForUser(c, accessToken)
      await request(
        c,
        '/rest/v1/rpc/chapchap_chat_delete_message_for_self',
        {
          method: 'POST',
          body: JSON.stringify({p_convo_id: convoId, p_message_id: messageId}),
        },
        accessToken,
      )
      const message = await buildChatMessageForId(
        c,
        accessToken,
        viewer.id,
        messageId,
      )
      if (message.$type !== 'chat.bsky.convo.defs#deletedMessageView') {
        throw new Error('CHAPCHAP_CHAT_INVALID_CONVO')
      }
      return message
    },

    async setReaction(
      {
        convoId,
        messageId,
        value,
        add,
      }: {convoId: string; messageId: string; value: string; add: boolean},
      accessToken: string,
    ) {
      const viewer = await profileForUser(c, accessToken)
      if (!value || value.length > 64 || Array.from(value).length === 0) {
        throw new Error('CHAPCHAP_CHAT_REACTION_INVALID_VALUE')
      }
      await request(
        c,
        '/rest/v1/rpc/chapchap_chat_set_reaction',
        {
          method: 'POST',
          body: JSON.stringify({
            p_convo_id: convoId,
            p_message_id: messageId,
            p_value: value,
            p_add: add,
          }),
        },
        accessToken,
      )
      const message = await buildChatMessageForId(
        c,
        accessToken,
        viewer.id,
        messageId,
      )
      if (message.$type !== 'chat.bsky.convo.defs#messageView') {
        throw new Error('CHAPCHAP_CHAT_REACTION_MESSAGE_DELETED')
      }
      return {message}
    },

    async getLog({cursor}: {cursor?: string}, accessToken: string) {
      const viewer = await profileForUser(c, accessToken)
      if (!cursor) {
        const latest = await request<Pick<ChatLogRow, 'rev'>[]>(
          c,
          `/rest/v1/chapchap_chat_logs?select=rev&user_id=eq.${encodeURIComponent(viewer.id)}&order=rev.desc&limit=1`,
          {},
          accessToken,
        )
        return {
          logs: [],
          cursor: latest?.[0] ? formatChatRev(latest[0].rev) : undefined,
        }
      }
      const cursorRev = parseChatRev(cursor)
      if (!cursorRev) throw new Error('CHAPCHAP_CHAT_INVALID_REQUEST')
      const rows =
        (await request<ChatLogRow[]>(
          c,
          `/rest/v1/chapchap_chat_logs?select=*&user_id=eq.${encodeURIComponent(viewer.id)}&rev=gt.${cursorRev}&order=rev.asc&limit=100`,
          {},
          accessToken,
        )) || []
      const logs = await chatLogsFor(c, accessToken, viewer.id, rows)
      return {
        logs,
        cursor: rows.length
          ? formatChatRev(rows[rows.length - 1].rev)
          : undefined,
      }
    },

    /** List enrolled schools (id + handle suffix) for account creation. */
    async listSchools() {
      return request<{id: string; handle_suffix: string}[]>(
        c,
        '/rest/v1/chapchap_schools?select=id%2Chandle_suffix',
        {},
      )
    },

    /** Get private preferences attached to the current account. */
    async getPreferences(accessToken: string) {
      const viewer = await viewerFor(c, accessToken)
      /*
       * Preferences hang off a profile row, which guests do not have. They get
       * the new-account defaults instead of an error on every launch.
       *
       * The saved-feeds entry is load-bearing, not cosmetic: the client treats
       * "no savedFeedsPrefV2 and no v1 pref" as a first-run migration and writes
       * the defaults back with putPreferences. A guest write is refused by
       * migration 009, so an empty list here would leave the Home screen stuck
       * on a preferences error.
       */
      if (!viewer.profile) return {preferences: [defaultSavedFeeds()]}
      const rows = await request<{key: string; value: unknown}[]>(
        c,
        `/rest/v1/chapchap_preferences?select=key%2Cvalue&profile_id=eq.${encodeURIComponent(viewer.profile.id)}`,
        {},
        accessToken,
      )
      const preferences = (rows || []).map(({key, value}) => ({
        $type: key,
        ...(value as object),
      })) as app.bsky.actor.defs.Preferences
      return {preferences}
    },

    /** Set the private preferences attached to the account. */
    async putPreferences(
      accessToken: string,
      {preferences}: {preferences: app.bsky.actor.defs.Preferences},
    ) {
      const profile = await profileForUser(c, accessToken)
      const now = toDatetimeString(new Date())
      const upserts = preferences.map(pref => {
        const key = (pref as any).$type as string
        const value: Record<string, unknown> = {...pref}
        delete value.$type
        return {profile_id: profile.id, key, value, updated_at: now}
      })
      await request(
        c,
        '/rest/v1/chapchap_preferences?on_conflict=profile_id,key',
        {
          method: 'POST',
          /*
           * `on_conflict` only names the conflict target. PostgREST decides
           * what to do on a conflict from `Prefer: resolution=merge-duplicates`
           * (Plan.hs passes `preferResolution` through; QueryBuilder.hs emits
           * the ON CONFLICT clause only when it is present). Without the header
           * the row is a plain INSERT that raises 23505 the moment the key
           * already exists - i.e. the second write of any preference failed.
           * That silently broke every preference update, including the NUX
           * "completed" flag this app writes on each launch.
           */
          headers: {Prefer: 'resolution=merge-duplicates'},
          body: JSON.stringify(upserts),
        },
        accessToken,
      )
      return {}
    },

    /**
     * Save a moderation report to the ChapChap review queue.
     *
     * Profile DIDs are deterministic hashes of profile UUIDs, not reversible
     * identifiers. Resolve them only against the viewer's already-authorized
     * school network, then let report RLS independently enforce membership.
     */
    async createReport(
      {
        reason,
        reasonType,
        subject,
      }: {
        reason: string
        reasonType?: string
        subject: unknown
      },
      accessToken: string,
    ) {
      const reporter = await profileForUser(c, accessToken)
      if (!reason.trim() && !reasonType?.trim()) {
        throw new Error('A report reason is required')
      }
      if (!subject || typeof subject !== 'object') {
        throw new Error('Invalid report subject')
      }

      const value = subject as {$type?: unknown; uri?: unknown; did?: unknown}
      let postId: string | null = null
      let subjectId: string | null = null

      if (
        value.$type === 'com.atproto.repo.strongRef' &&
        typeof value.uri === 'string' &&
        /^at:\/\/[^/]+\/app\.bsky\.feed\.post\/[0-9a-f-]+$/i.test(value.uri)
      ) {
        postId = postIdFromUri(value.uri)
        if (!postId) throw new Error('Invalid report post reference')
      } else if (
        value.$type === 'com.atproto.admin.defs#repoRef' &&
        typeof value.did === 'string' &&
        value.did.startsWith('did:')
      ) {
        const {rows} = await networkProfiles(c, accessToken)
        const profile = resolveActor(value.did, rows)
        if (!profile) throw new Error('NotFound')
        subjectId = profile.id
      } else {
        throw new Error('Unsupported report subject')
      }

      await request(
        c,
        '/rest/v1/chapchap_reports',
        {
          method: 'POST',
          headers: {Prefer: 'return=minimal'},
          body: JSON.stringify([
            {
              reporter_id: reporter.id,
              post_id: postId,
              subject_id: subjectId,
              reason: reasonType
                ? `${reasonType}${reason.trim() ? `: ${reason.trim()}` : ''}`
                : reason.trim(),
            },
          ]),
        },
        accessToken,
      )
      return {}
    },

    /** Get a detailed profile view of an actor (handle or did). */
    async getProfile(
      {actor}: {actor: string},
      accessToken: string,
    ): Promise<app.bsky.actor.defs.ProfileViewDetailed> {
      const {rows, schools, viewer} = await networkProfiles(c, accessToken)
      const viewerDid = didForUser(viewer.userId)
      const row = resolveActor(actor, rows)
      if (!row) throw new Error('NotFound')
      const did = didForUser(row.id)
      // Guests follow nobody, so the relationship lookups are skipped rather
      // than run against a profile id they do not have.
      const [
        following,
        followedBy,
        imagesByProfile,
        countsByProfile,
        declarationsByProfile,
      ] = await Promise.all([
        viewer.profile
          ? isFollowing(c, viewer.profile.id, row.id, accessToken)
          : Promise.resolve(false),
        viewer.profile
          ? isFollowing(c, row.id, viewer.profile.id, accessToken)
          : Promise.resolve(false),
        profileImagesFor(c, accessToken, [row]),
        profileCountsFor(c, [row.id], accessToken),
        chatDeclarationsFor(c, accessToken, [row.id]),
      ])
      return profileViewDetailedFor(
        row,
        did,
        schools[row.school_id] ?? '',
        viewerDid,
        following,
        followedBy,
        imagesByProfile.get(row.id),
        countsByProfile.get(row.id),
        declarationsByProfile.get(row.id),
      )
    },

    /** Get detailed profile views for a list of actors. */
    async getProfiles(
      {actors}: {actors: string[]},
      accessToken: string,
    ): Promise<app.bsky.actor.getProfiles.$OutputBody> {
      const {rows, schools, viewer} = await networkProfiles(c, accessToken)
      const viewerDid = didForUser(viewer.userId)
      const matched = actors
        .map(actor => resolveActor(actor, rows))
        .filter((row): row is ProfileRow => Boolean(row))
      const matchedIds = matched.map(row => row.id)
      const [
        imagesByProfile,
        countsByProfile,
        declarationsByProfile,
        followed,
        followedBy,
      ] = await Promise.all([
        profileImagesFor(c, accessToken, matched),
        profileCountsFor(c, matchedIds, accessToken),
        chatDeclarationsFor(c, accessToken, matchedIds),
        followedAmong(c, viewer.profile?.id ?? null, matchedIds, accessToken),
        followedByAmong(c, viewer.profile?.id ?? null, matchedIds, accessToken),
      ])
      const profiles: app.bsky.actor.defs.ProfileViewDetailed[] = matched.map(
        row =>
          profileViewDetailedFor(
            row,
            didForUser(row.id),
            schools[row.school_id] ?? '',
            viewerDid,
            followed.has(row.id),
            followedBy.has(row.id),
            imagesByProfile.get(row.id),
            countsByProfile.get(row.id),
            declarationsByProfile.get(row.id),
          ),
      )
      return {profiles}
    },

    /** Who an actor follows, as profile views (the profile screen's lists). */
    async getFollows(
      {actor, limit = 50}: {actor: string; limit?: number; cursor?: string},
      accessToken: string,
    ) {
      const {rows, schools, viewer} = await networkProfiles(c, accessToken)
      const subject = resolveActor(actor, rows)
      if (!subject) throw new Error('NotFound')
      const edges = await request<{followed_id: string}[]>(
        c,
        `/rest/v1/chapchap_follows?select=followed_id&follower_id=eq.${encodeURIComponent(
          subject.id,
        )}&order=created_at.desc&limit=${limit}`,
        {},
        accessToken,
      )
      const ids = (edges || []).map(edge => edge.followed_id)
      const listed = rows.filter(row => ids.includes(row.id))
      const avatars = await avatarsFor(c, accessToken, listed)
      const followed = await followedAmong(
        c,
        viewer.profile?.id ?? null,
        listed.map(row => row.id),
        accessToken,
      )
      return {
        subject: profileViewFor(
          subject,
          didForUser(subject.id),
          schools[subject.school_id] ?? '',
          didForUser(viewer.userId),
          followed.has(subject.id),
          null,
          avatars.get(subject.id),
        ),
        follows: listed.map(row =>
          profileViewFor(
            row,
            didForUser(row.id),
            schools[row.school_id] ?? '',
            didForUser(viewer.userId),
            followed.has(row.id),
            null,
            avatars.get(row.id),
          ),
        ),
        cursor: undefined,
      }
    },

    /** Who follows an actor, as profile views. */
    async getFollowers(
      {actor, limit = 50}: {actor: string; limit?: number; cursor?: string},
      accessToken: string,
    ) {
      const {rows, schools, viewer} = await networkProfiles(c, accessToken)
      const subject = resolveActor(actor, rows)
      if (!subject) throw new Error('NotFound')
      const edges = await request<{follower_id: string}[]>(
        c,
        `/rest/v1/chapchap_follows?select=follower_id&followed_id=eq.${encodeURIComponent(
          subject.id,
        )}&order=created_at.desc&limit=${limit}`,
        {},
        accessToken,
      )
      const ids = (edges || []).map(edge => edge.follower_id)
      const listed = rows.filter(row => ids.includes(row.id))
      const avatars = await avatarsFor(c, accessToken, listed)
      const followed = await followedAmong(
        c,
        viewer.profile?.id ?? null,
        listed.map(row => row.id),
        accessToken,
      )
      return {
        subject: profileViewFor(
          subject,
          didForUser(subject.id),
          schools[subject.school_id] ?? '',
          didForUser(viewer.userId),
          followed.has(subject.id),
          null,
          avatars.get(subject.id),
        ),
        followers: listed.map(row =>
          profileViewFor(
            row,
            didForUser(row.id),
            schools[row.school_id] ?? '',
            didForUser(viewer.userId),
            followed.has(row.id),
            null,
            avatars.get(row.id),
          ),
        ),
        cursor: undefined,
      }
    },

    /** List the current user's same-school block records as profile views. */
    async getBlocks(
      {limit = 50, cursor}: {limit?: number; cursor?: string},
      accessToken: string,
    ) {
      const {
        rows: networkRows,
        schools,
        viewer,
      } = await networkProfiles(c, accessToken)
      const profile = viewer.profile
      if (!profile) throw new Error(GUEST_READ_ONLY_MESSAGE)
      const pageLimit = boundedChatLimit(limit)
      let query =
        `/rest/v1/chapchap_blocks?select=blocked_id,created_at&blocker_id=eq.${encodeURIComponent(profile.id)}` +
        '&order=created_at.desc'
      if (cursor) query += `&created_at=lt.${encodeURIComponent(cursor)}`
      query += `&limit=${pageLimit + 1}`
      const blockRows =
        (await request<{blocked_id: string; created_at: string}[]>(
          c,
          query,
          {},
          accessToken,
        )) || []
      const hasMore = blockRows.length > pageLimit
      const page = blockRows.slice(0, pageLimit)
      const byId = new Map(networkRows.map(row => [row.id, row]))
      const blocked = page.flatMap(block => {
        const row = byId.get(block.blocked_id)
        return row ? [row] : []
      })
      const ids = blocked.map(row => row.id)
      const [avatars, declarations, followed, followedBy] = await Promise.all([
        avatarsFor(c, accessToken, blocked),
        chatDeclarationsFor(c, accessToken, ids),
        followedAmong(c, profile.id, ids, accessToken),
        followedByAmong(c, profile.id, ids, accessToken),
      ])
      return {
        blocks: blocked.map(row =>
          profileViewFor(
            row,
            didForUser(row.id),
            schools[row.school_id] ?? '',
            didForUser(profile.id),
            followed.has(row.id),
            followedBy.has(row.id),
            avatars.get(row.id),
            declarations.get(row.id),
          ),
        ),
        cursor:
          hasMore && page.length ? page[page.length - 1].created_at : undefined,
      }
    },

    /** Typeahead search over network profiles by handle or display name. */
    async searchActorsTypeahead(
      {term, limit = 10}: {term: string; limit?: number},
      accessToken: string,
    ) {
      const {rows, schools, viewer} = await networkProfiles(c, accessToken)
      const q = term.toLowerCase()
      // See searchActors: never include the viewer in their own results.
      const viewerId = viewer.profile?.id
      const candidates = (
        viewer.profile
          ? rows.filter(row => row.school_id === viewer.profile!.school_id)
          : rows
      ).filter(row => row.id !== viewerId)
      const matches = candidates
        .filter(
          r =>
            r.handle.toLowerCase().includes(q) ||
            (r.display_name || '').toLowerCase().includes(q),
        )
        .slice(0, limit)
      const ids = matches.map(row => row.id)
      const [avatars, declarations, followed, followedBy] = await Promise.all([
        avatarsFor(c, accessToken, matches),
        chatDeclarationsFor(c, accessToken, ids),
        followedAmong(c, viewer.profile?.id ?? null, ids, accessToken),
        followedByAmong(c, viewer.profile?.id ?? null, ids, accessToken),
      ])
      const viewerDid = didForUser(viewer.userId)
      return {
        actors: matches.map(row => {
          const did = didForUser(row.id)
          const profile = profileViewBasic(
            row,
            did,
            avatars.get(row.id),
            declarations.get(row.id),
          )
          return {
            ...profile,
            verification: verificationStateFor(row),
            viewer: {
              $type: 'app.bsky.actor.defs#viewerState' as const,
              following: followed.has(row.id)
                ? (`at://${viewerDid}/app.bsky.graph.follow/${row.id}` as AtUriString)
                : undefined,
              followedBy: followedBy.has(row.id)
                ? (`at://${viewerDid}/app.bsky.graph.follow/${did}` as AtUriString)
                : undefined,
            },
          }
        }),
      }
    },

    /**
     * Search people in my school.
     *
     * `searchActors` is what the search screen calls; typeahead alone only
     * serves the composer's mention picker. Scoped to the caller's own school
     * on purpose: "search people in my school" is the feature, and a student
     * has no reason to find someone at another campus through search. Guests
     * have no school, so they search the network they were granted.
     */
    async searchActors(
      {q, term, limit = 25}: {q?: string; term?: string; limit?: number},
      accessToken: string,
    ) {
      const viewer = await viewerFor(c, accessToken)
      const mySchool = viewer.profile?.school_id
      if (!viewer.profile || !mySchool) return {actors: [], cursor: undefined}
      const query = (q ?? term ?? '').trim().replace(/[(),*%\\]/g, '')
      const resultLimit = Math.min(Math.max(0, limit), 25)
      const schoolRows = await request<{id: string; name: string}[]>(
        c,
        `/rest/v1/chapchap_schools?select=id%2Cname&id=eq.${encodeURIComponent(mySchool)}&limit=1`,
        {},
        accessToken,
      )
      const schools = Object.fromEntries(
        (schoolRows || []).map(school => [school.id, school.name]),
      )
      const searchFilter = query
        ? `&or=${encodeURIComponent(`(handle.ilike.*${query}*,display_name.ilike.*${query}*)`)}`
        : ''
      const rows = await request<ProfileRow[]>(
        c,
        `/rest/v1/chapchap_profiles?select=*&school_id=eq.${encodeURIComponent(mySchool)}${searchFilter}&limit=${resultLimit}`,
        {},
        accessToken,
      )
      /*
       * Never offer the viewer to themselves. The database returns only the
       * matching school profiles, and this last local filter excludes self.
       */
      const candidates = (rows || []).filter(
        row => row.id !== viewer.profile?.id,
      )
      const matched = candidates.slice(0, resultLimit)
      const matchedIds = matched.map(row => row.id)
      const [avatars, followed, followedBy, declarations] = await Promise.all([
        avatarsFor(c, accessToken, matched),
        followedAmong(c, viewer.profile?.id ?? null, matchedIds, accessToken),
        followedByAmong(c, viewer.profile?.id ?? null, matchedIds, accessToken),
        chatDeclarationsFor(c, accessToken, matchedIds),
      ])
      return {
        actors: matched.map(row =>
          profileViewFor(
            row,
            didForUser(row.id),
            schools[row.school_id] ?? '',
            didForUser(viewer.userId),
            followed.has(row.id),
            followedBy.has(row.id),
            avatars.get(row.id),
            declarations.get(row.id),
          ),
        ),
        cursor: undefined,
      }
    },

    /**
     * `app.bsky.graph.getSuggestedFollowsByActor` - who to follow after
     * following `actor`.
     *
     * Fired by the composer's post-publish suggestions (and by the profile's
     * "similar accounts" affordance). Upstream this is a graph-similarity
     * recommendation; this backend has no follow graph to walk beyond one
     * school, so it answers with the rest of the school - which is exactly the
     * pool the Explore screen already offers, and better than an empty list
     * that would render as "no suggestions".
     *
     * The shape is the lexicon's: `suggestions` plus `isFallback`. `isFallback`
     * is `true` because this is not a personalised recommendation.
     */
    async getSuggestedFollowsByActor(
      {actor, limit = 25}: {actor: string; limit?: number},
      accessToken: string,
    ) {
      const target = await profileForIdentifier(c, accessToken, actor)
      const {views} = await schoolSuggestionPool(c, accessToken, {
        limit,
        unfollowedOnly: true,
        excludeIds: target ? [target.id] : [],
      })
      return {suggestions: views, isFallback: true}
    },

    /**
     * `app.bsky.graph.getKnownFollowers` - followers of `actor` that the viewer
     * also follows. The profile header renders this as "followed by X, Y".
     */
    async getKnownFollowers(
      {
        actor,
        limit = 50,
        cursor,
      }: {actor: string; limit?: number; cursor?: string},
      accessToken: string,
    ) {
      const {viewer} = await networkProfiles(c, accessToken)
      const subject = await profileForIdentifier(c, accessToken, actor)
      if (!subject) throw new Error('NotFound')
      if (!viewer.profile) {
        // A guest follows nobody, so it knows no shared followers.
        return {
          subject: profileViewFor(
            subject,
            didForUser(subject.id),
            '',
            didForUser(viewer.userId),
            false,
            false,
            undefined,
            undefined,
          ),
          followers: [] as app.bsky.actor.defs.ProfileView[],
          cursor: undefined,
        }
      }
      // Followers of the subject, then keep the ones the viewer follows.
      const mine = await request<{followed_id: string; created_at: string}[]>(
        c,
        `/rest/v1/chapchap_follows?select=followed_id,created_at&follower_id=eq.${encodeURIComponent(
          viewer.profile.id,
        )}&limit=1000`,
        {},
        accessToken,
      )
      const iFollow = new Set((mine || []).map(row => row.followed_id))
      if (!iFollow.size) {
        return {
          subject: profileViewFor(
            subject,
            didForUser(subject.id),
            '',
            didForUser(viewer.userId),
            false,
            false,
            undefined,
            undefined,
          ),
          followers: [] as app.bsky.actor.defs.ProfileView[],
          cursor: undefined,
        }
      }
      let query = `/rest/v1/chapchap_follows?select=follower_id,created_at&followed_id=eq.${encodeURIComponent(
        subject.id,
      )}&order=created_at.desc&limit=${limit}`
      if (cursor) query += `&created_at=lt.${encodeURIComponent(cursor)}`
      const theirFollowers = await request<
        {follower_id: string; created_at: string}[]
      >(c, query, {}, accessToken)
      const known = (theirFollowers || [])
        .filter(row => iFollow.has(row.follower_id))
        .map(row => row.follower_id)
      const {rows, schools} = await networkProfiles(c, accessToken)
      const byId = new Map(rows.map(row => [row.id, row]))
      const listed = known
        .map(id => byId.get(id))
        .filter((row): row is (typeof rows)[number] => Boolean(row))
      const avatars = await avatarsFor(c, accessToken, listed)
      return {
        subject: profileViewFor(
          subject,
          didForUser(subject.id),
          schools[subject.school_id] ?? '',
          didForUser(viewer.userId),
          true,
          false,
          undefined,
          undefined,
        ),
        followers: listed.map(row =>
          profileViewFor(
            row,
            didForUser(row.id),
            schools[row.school_id] ?? '',
            didForUser(viewer.userId),
            true,
            false,
            avatars.get(row.id),
            undefined,
          ),
        ),
        cursor:
          (theirFollowers || []).length === limit
            ? (theirFollowers[theirFollowers.length - 1]?.created_at ??
              undefined)
            : undefined,
      }
    },

    /**
     * `app.bsky.graph.getRelationships` - the viewer's relationship to each of
     * `others`. The moderation and "known followers" surfaces use it to decide
     * what to show without fetching each profile.
     */
    async getRelationships(
      {actor, others}: {actor?: string; others: string[]},
      accessToken: string,
    ) {
      const {rows, viewer} = await networkProfiles(c, accessToken)
      const selfId =
        viewer.profile?.id ??
        (actor ? (await profileForIdentifier(c, accessToken, actor))?.id : null)
      const wanted = (others || []).filter(Boolean)
      if (!selfId) {
        // No viewer profile means no relationship to report, but each actor is
        // still a real (or not-found) answer - never a missing entry.
        return {
          actor: actor ? didForUser(selfId ?? '') : undefined,
          relationships: wanted.map(did => ({
            $type: 'app.bsky.graph.defs#notFoundActor' as const,
            actor: did,
            notFound: true,
          })),
        }
      }
      const targets = wanted
        .map(other => ({did: other, row: resolveActor(other, rows)}))
        .filter(
          (t): t is {did: string; row: (typeof rows)[number]} =>
            t.row !== undefined,
        )
      const targetIds = targets.map(t => t.row.id)
      const [iFollow, followMe] = await Promise.all([
        followedAmong(c, selfId, targetIds, accessToken),
        followedByAmong(c, selfId, targetIds, accessToken),
      ])
      const selfDid = didForUser(selfId)
      return {
        actor: selfDid,
        relationships: targets.map(({row}) => ({
          $type: 'app.bsky.graph.defs#relationship' as const,
          did: didForUser(row.id),
          following: iFollow.has(row.id)
            ? (`at://${selfDid}/app.bsky.graph.follow/${row.id}` as AtUriString)
            : undefined,
          followedBy: followMe.has(row.id)
            ? (`at://${didForUser(row.id)}/app.bsky.graph.follow/${selfId}` as AtUriString)
            : undefined,
        })),
      }
    },

    /**
     * `app.bsky.graph.getMutes` - the accounts the viewer has muted.
     *
     * There is no mute storage on this backend: `muteActor`/`unmuteActor` are
     * client-side, so the honest answer is an empty list rather than a failure.
     * Returning the lexicon's shape keeps the muted-accounts screen rendering an
     * empty state instead of an error toast.
     */
    async getMutes(
      _params: {limit?: number; cursor?: string},
      _accessToken: string,
    ) {
      return {mutes: [] as app.bsky.actor.defs.ProfileView[], cursor: undefined}
    },

    /**
     * `app.bsky.feed.getQuotes` - quote posts of `uri`.
     *
     * The engine stores `quote_id` on every post that quotes another, so this is
     * a direct read rather than a scan of records.
     */
    async getQuotes(
      {uri, limit = 50, cursor}: {uri: string; limit?: number; cursor?: string},
      accessToken: string,
    ) {
      const postId = uri.split('/').pop() ?? ''
      const viewer = await viewerFor(c, accessToken)
      const viewerDid = didForUser(viewer.userId)
      let query = `/rest/v1/chapchap_posts?select=*&quote_id=eq.${encodeURIComponent(
        postId,
      )}&order=created_at.desc&limit=${limit}`
      if (cursor) query += `&created_at=lt.${encodeURIComponent(cursor)}`
      const rows = (await request<PostRow[]>(c, query, {}, accessToken)) || []
      const authorIds = Array.from(new Set(rows.map(row => row.author_id)))
      const authors = authorIds.length
        ? await request<ProfileRow[]>(
            c,
            `/rest/v1/chapchap_profiles?select=*&id=in.(${authorIds
              .map(encodeURIComponent)
              .join(',')})`,
            {},
            accessToken,
          )
        : []
      const byAuthor = new Map((authors || []).map(row => [row.id, row]))
      const ctx = await viewerReactions(
        c,
        viewer,
        accessToken,
        viewerDid,
        rows.map(row => row.id),
      )
      const posts: app.bsky.feed.defs.PostView[] = []
      for (const row of rows) {
        const author = byAuthor.get(row.author_id)
        if (!author) continue
        posts.push(await postView(c, row, author, ctx, accessToken))
      }
      return {
        uri: uri as `${string}:${string}`,
        cid: '',
        posts,
        cursor:
          rows.length === limit
            ? (rows[rows.length - 1]?.created_at ?? undefined)
            : undefined,
      }
    },

    /**
     * `app.bsky.actor.getSuggestions` - the classic "who to follow" list.
     */
    async getSuggestions(
      {limit = 50, cursor}: {limit?: number; cursor?: string},
      accessToken: string,
    ) {
      const start = cursor ? Math.max(0, Number(cursor) || 0) : 0
      const {views} = await schoolSuggestionPool(c, accessToken, {
        limit: start + Math.max(limit, 0),
        unfollowedOnly: true,
      })
      const page = views.slice(start)
      return {
        actors: page,
        cursor:
          views.length > start + page.length
            ? String(start + page.length)
            : undefined,
      }
    },

    /**
     * `app.bsky.unspecced.getSuggestedUsers` and
     * `app.bsky.unspecced.getSuggestedUsersForExplore`.
     *
     * Both are "people to follow" surfaces over the same school pool; they
     * differ only in the response key (`actors` in both) and the trailing rec
     * fields, which this backend leaves undefined because it does no ranking.
     */
    async getSuggestedUsers(
      {limit = 25}: {category?: string; limit?: number},
      accessToken: string,
    ) {
      const {views} = await schoolSuggestionPool(c, accessToken, {
        limit,
        unfollowedOnly: true,
      })
      return {actors: views}
    },

    /**
     * `app.bsky.unspecced.getSuggestedUsersSkeleton` - the placeholder the
     * client renders while the real suggestions load.
     *
     * Answering with the real dids is what the client wants: it resolves them
     * through `getProfiles`, so a skeleton built from real people turns into the
     * real cards without a second round trip.
     */
    async getSuggestedUsersSkeleton(
      {limit = 25}: {limit?: number},
      accessToken: string,
    ) {
      const {views} = await schoolSuggestionPool(c, accessToken, {
        limit,
        unfollowedOnly: true,
      })
      // Each view already carries the did it was built from.
      return {
        dids: views.map(view => view.did),
      }
    },

    /**
     * Who liked a post. One hop from the core loop: tapping the like count on
     * your own post opens this list, so it must not be a 501.
     */
    async getLikes(
      {uri, limit = 50}: {uri: string; limit?: number; cursor?: string},
      accessToken: string,
    ) {
      const postId = uri.split('/').pop() ?? ''
      const {rows, schools, viewer} = await networkProfiles(c, accessToken)
      const likes = await request<{actor_id: string; created_at: string}[]>(
        c,
        `/rest/v1/chapchap_post_likes?select=actor_id,created_at&post_id=eq.${encodeURIComponent(
          postId,
        )}&order=created_at.desc&limit=${limit}`,
        {},
        accessToken,
      )
      const byId = new Map(rows.map(row => [row.id, row]))
      const listed = (likes || [])
        .map(like => byId.get(like.actor_id))
        .filter((row): row is (typeof rows)[number] => Boolean(row))
      const avatars = await avatarsFor(c, accessToken, listed)
      const followed = await followedAmong(
        c,
        viewer.profile?.id ?? null,
        listed.map(row => row.id),
        accessToken,
      )
      return {
        uri: uri as `${string}:${string}`,
        cid: '',
        likes: (likes || []).flatMap(like => {
          const row = byId.get(like.actor_id)
          if (!row) return []
          return [
            {
              $type: 'app.bsky.feed.getLikes#like' as const,
              indexedAt: like.created_at,
              createdAt: like.created_at,
              actor: profileViewFor(
                row,
                didForUser(row.id),
                schools[row.school_id] ?? '',
                didForUser(viewer.userId),
                followed.has(row.id),
                null,
                avatars.get(row.id),
              ),
            },
          ]
        }),
        cursor: undefined,
      }
    },

    /** Who reposted a post; the other count on the same row. */
    async getRepostedBy(
      {uri, limit = 50}: {uri: string; limit?: number; cursor?: string},
      accessToken: string,
    ) {
      const postId = uri.split('/').pop() ?? ''
      const {rows, schools, viewer} = await networkProfiles(c, accessToken)
      const reposts = await request<{actor_id: string; created_at: string}[]>(
        c,
        `/rest/v1/chapchap_post_reposts?select=actor_id,created_at&post_id=eq.${encodeURIComponent(
          postId,
        )}&order=created_at.desc&limit=${limit}`,
        {},
        accessToken,
      )
      const byId = new Map(rows.map(row => [row.id, row]))
      const listed = (reposts || [])
        .map(repost => byId.get(repost.actor_id))
        .filter((row): row is (typeof rows)[number] => Boolean(row))
      const avatars = await avatarsFor(c, accessToken, listed)
      const followed = await followedAmong(
        c,
        viewer.profile?.id ?? null,
        listed.map(row => row.id),
        accessToken,
      )
      return {
        uri: uri as `${string}:${string}`,
        cid: '',
        repostedBy: (reposts || []).flatMap(repost => {
          const row = byId.get(repost.actor_id)
          if (!row) return []
          return [
            profileViewFor(
              row,
              didForUser(row.id),
              schools[row.school_id] ?? '',
              didForUser(viewer.userId),
              followed.has(row.id),
              null,
              avatars.get(row.id),
            ),
          ]
        }),
        cursor: undefined,
      }
    },

    /** List notifications for the requesting account, in lexicon shape. */
    async listNotifications(
      {
        limit = 50,
        cursor,
        reasons,
      }: {limit?: number; cursor?: string; reasons?: string[]},
      accessToken: string,
    ) {
      const {
        rows: profiles,
        schools,
        viewer,
      } = await networkProfiles(c, accessToken)
      // Guests have no recipient profile or notifications.
      if (!viewer.profile) return {cursor: undefined, notifications: []}

      const rows = await getNotificationRows(c, accessToken, {
        recipientId: viewer.profile.id,
        limit,
        cursor,
        reasons,
      })
      const profileById = new Map(
        profiles.map(profile => [profile.id, profile]),
      )
      const actors = rows.flatMap(row => {
        const actor = profileById.get(row.actor_id)
        return actor ? [actor] : []
      })
      const avatars = await avatarsFor(c, accessToken, actors)
      const following = await followedAmong(
        c,
        viewer.profile.id,
        actors.map(actor => actor.id),
        accessToken,
      )
      const postRows = await getPostsById(
        c,
        accessToken,
        rows.map(row => row.post_id ?? ''),
      )
      const notifications: app.bsky.notification.listNotifications.Notification[] =
        []
      for (const row of rows) {
        if (!isNotificationKind(row.kind)) continue
        const actor = profileById.get(row.actor_id)
        if (!actor) continue
        const actorDid = didForUser(actor.id)
        const activityPost = row.post_id ? postRows.get(row.post_id) : undefined
        const targetPost =
          row.kind === 'like' || row.kind === 'repost'
            ? activityPost
            : undefined
        if ((row.kind === 'like' || row.kind === 'repost') && !targetPost) {
          continue
        }
        if (
          (row.kind === 'reply' ||
            row.kind === 'mention' ||
            row.kind === 'quote') &&
          !activityPost
        ) {
          continue
        }
        const uri =
          row.notification_uri ??
          (activityPost &&
          (row.kind === 'reply' ||
            row.kind === 'mention' ||
            row.kind === 'quote')
            ? `at://${didForUser(activityPost.author_id)}/app.bsky.feed.post/${activityPost.id}`
            : notificationUriFor(row, actorDid))
        const record = await notificationRecordFor({
          row,
          post: activityPost,
          recipientDid: didForUser(viewer.profile.id),
          targetPost,
        })
        if (!isValidNotificationRecord(row.kind, record)) continue
        const author = profileViewFor(
          actor,
          actorDid,
          schools[actor.school_id] ?? '',
          didForUser(viewer.profile.id),
          following.has(actor.id),
          null,
          avatars.get(actor.id),
        )
        const notification = {
          $type:
            'app.bsky.notification.listNotifications#notification' as const,
          cid: (await cidFor(
            record,
          )) as app.bsky.notification.listNotifications.Notification['cid'],
          uri: uri as AtUriString,
          author,
          isRead: Boolean(row.read_at),
          reason: row.kind,
          record:
            record as app.bsky.notification.listNotifications.Notification['record'],
          indexedAt: row.created_at as DatetimeString,
          reasonSubject: row.reason_subject
            ? (row.reason_subject as AtUriString)
            : undefined,
        }
        try {
          notifications.push(
            app.bsky.notification.listNotifications.notification.$validate(
              notification,
            ),
          )
        } catch {
          // A stale or malformed row must not make the whole endpoint invalid.
        }
      }
      const pageSize = Math.max(1, Math.min(100, Math.floor(limit)))
      const nextCursor =
        rows.length === pageSize
          ? notificationCursor(rows[rows.length - 1])
          : undefined
      const seenAt = latestReadAt(rows)
      return {cursor: nextCursor, seenAt, notifications}
    },

    /** The grouped feed consumed by the current Notifications screen. */
    async getGroupedNotifications(
      {
        feed = 'all',
        limit = 30,
        cursor,
      }: {
        feed?: string
        limit?: number
        cursor?: string
      },
      accessToken: string,
    ): Promise<app.bsky.notification.getGroupedNotifications.$OutputBody> {
      // ChapChap has no post-subscription table, so the activity feed is
      // intentionally empty rather than returning an invalid/unsupported XRPC.
      if (feed === 'activity') return {groups: [], relatedViews: []}

      const {
        rows: profiles,
        schools,
        viewer,
      } = await networkProfiles(c, accessToken)
      if (!viewer.profile) return {groups: [], relatedViews: []}

      let reasons: string[] | undefined
      let actorIds: string[] | undefined
      if (feed === 'followers') reasons = ['follow']
      if (feed === 'conversations') reasons = ['reply', 'mention', 'quote']
      if (feed === 'people-i-follow') {
        const follows = await request<{followed_id: string}[]>(
          c,
          `/rest/v1/chapchap_follows?select=followed_id&follower_id=eq.${encodeURIComponent(viewer.profile.id)}`,
          {},
          accessToken,
        )
        actorIds = (follows || []).map(row => row.followed_id)
      }

      const rows = await getNotificationRows(c, accessToken, {
        recipientId: viewer.profile.id,
        limit: Math.min(50, limit),
        cursor,
        reasons,
        actorIds,
      })
      const supportedRows = rows.filter(row => isNotificationKind(row.kind))
      const pageSize = Math.max(1, Math.min(50, Math.floor(limit)))
      const nextCursor =
        rows.length === pageSize
          ? notificationCursor(rows[rows.length - 1])
          : undefined
      const seenAt = latestReadAt(rows)
      if (!supportedRows.length) {
        return {cursor: nextCursor, seenAt, groups: [], relatedViews: []}
      }

      const profileById = new Map(
        profiles.map(profile => [profile.id, profile]),
      )
      const actorProfiles = supportedRows.flatMap(row => {
        const actor = profileById.get(row.actor_id)
        return actor &&
          (row.kind === 'like' ||
            row.kind === 'repost' ||
            row.kind === 'follow')
          ? [actor]
          : []
      })
      const avatars = await avatarsFor(c, accessToken, actorProfiles)
      const actorDids = new Set<string>()
      const relatedViews: NonNullable<
        app.bsky.notification.getGroupedNotifications.$OutputBody['relatedViews']
      > = []
      for (const actor of actorProfiles) {
        if (actorDids.has(didForUser(actor.id))) continue
        actorDids.add(didForUser(actor.id))
        relatedViews.push(
          profileViewBasic(
            actor,
            didForUser(actor.id),
            avatars.get(actor.id),
          ) as NonNullable<
            app.bsky.notification.getGroupedNotifications.$OutputBody['relatedViews']
          >[number],
        )
      }

      const initialPostIds = supportedRows.flatMap(row => {
        const ids = row.post_id ? [row.post_id] : []
        const reasonSubjectId = postIdFromUri(row.reason_subject)
        return reasonSubjectId ? [...ids, reasonSubjectId] : ids
      })
      const primaryPosts = await getPostsById(c, accessToken, initialPostIds)
      const parentIds = supportedRows.flatMap(row => {
        if (
          row.kind !== 'reply' &&
          row.kind !== 'mention' &&
          row.kind !== 'quote'
        ) {
          return []
        }
        const source = row.post_id ? primaryPosts.get(row.post_id) : undefined
        const parentId =
          postIdFromUri(row.reason_subject) ??
          (row.kind === 'quote' ? source?.quote_id : source?.reply_to_id)
        return parentId ? [parentId] : []
      })
      const posts = await getPostsById(c, accessToken, [
        ...initialPostIds,
        ...parentIds,
      ])
      const postAuthorRows = [...posts.values()].flatMap(post => {
        const author = profileById.get(post.author_id)
        return author ? [author] : []
      })
      const postAuthors = new Map(
        postAuthorRows.map(author => [author.id, author]),
      )
      const viewerDid = didForUser(viewer.profile.id)
      const postContext = await viewerReactions(
        c,
        viewer,
        accessToken,
        viewerDid,
        [...posts.keys()],
      )
      const postViews = new Map<string, app.bsky.feed.defs.PostView>()
      for (const post of posts.values()) {
        const author = postAuthors.get(post.author_id)
        if (!author) continue
        postViews.set(
          post.id,
          await postView(c, post, author, postContext, accessToken),
        )
      }
      const relatedPostUris = new Set<string>()
      for (const [postId, post] of posts) {
        const view = postViews.get(postId)
        if (!view || relatedPostUris.has(view.uri)) continue
        relatedPostUris.add(view.uri)
        relatedViews.push(
          view as NonNullable<
            app.bsky.notification.getGroupedNotifications.$OutputBody['relatedViews']
          >[number],
        )
      }

      const groups: app.bsky.notification.getGroupedNotifications.Group[] = []
      for (const row of supportedRows) {
        const actor = profileById.get(row.actor_id)
        const actorDid = actor ? didForUser(actor.id) : undefined
        let kind:
          | app.bsky.notification.getGroupedNotifications.Group['kind']
          | undefined

        if (row.kind === 'like' || row.kind === 'repost') {
          const target = row.post_id ? posts.get(row.post_id) : undefined
          if (!target || !actorDid) continue
          const postUri =
            `at://${didForUser(target.author_id)}/app.bsky.feed.post/${target.id}` as AtUriString
          kind =
            row.kind === 'like'
              ? {
                  $type:
                    'app.bsky.notification.getGroupedNotifications#likeGroup',
                  post: postUri,
                  items: [{actor: actorDid as DidString}],
                }
              : {
                  $type:
                    'app.bsky.notification.getGroupedNotifications#repostGroup',
                  post: postUri,
                  items: [{actor: actorDid as DidString}],
                }
        } else if (row.kind === 'follow') {
          if (!actorDid) continue
          kind = {
            $type: 'app.bsky.notification.getGroupedNotifications#followGroup',
            items: [{actor: actorDid as DidString}],
          }
        } else {
          const post = row.post_id ? posts.get(row.post_id) : undefined
          const postUri = post
            ? (`at://${didForUser(post.author_id)}/app.bsky.feed.post/${post.id}` as AtUriString)
            : undefined
          if (!post || !postUri) continue
          const parentId =
            postIdFromUri(row.reason_subject) ??
            (row.kind === 'quote' ? post.quote_id : post.reply_to_id)
          const parentPost = parentId ? posts.get(parentId) : undefined
          const parentUri = row.reason_subject
            ? (row.reason_subject as AtUriString)
            : parentPost
              ? (`at://${didForUser(parentPost.author_id)}/app.bsky.feed.post/${parentPost.id}` as AtUriString)
              : undefined
          if (row.kind === 'reply') {
            if (!parentUri) continue
            kind = {
              $type:
                'app.bsky.notification.getGroupedNotifications#replyNotification',
              post: postUri,
              parent: parentUri,
            }
          } else if (row.kind === 'quote') {
            kind = parentUri
              ? {
                  $type:
                    'app.bsky.notification.getGroupedNotifications#quoteNotification',
                  post: postUri,
                  parent: parentUri,
                }
              : {
                  $type:
                    'app.bsky.notification.getGroupedNotifications#quoteNotification',
                  post: postUri,
                }
          } else {
            kind = parentUri
              ? {
                  $type:
                    'app.bsky.notification.getGroupedNotifications#mentionNotification',
                  post: postUri,
                  parent: parentUri,
                }
              : {
                  $type:
                    'app.bsky.notification.getGroupedNotifications#mentionNotification',
                  post: postUri,
                }
          }
        }

        if (!kind) continue
        const group = {
          $type: 'app.bsky.notification.getGroupedNotifications#group' as const,
          id: row.id,
          kind,
          count: 1,
          isRead: Boolean(row.read_at),
          indexedAt: row.created_at as DatetimeString,
        }
        try {
          groups.push(
            app.bsky.notification.getGroupedNotifications.group.$validate(
              group,
            ),
          )
        } catch {
          // A stale or malformed row should be skipped, not fail the feed page.
        }
      }
      return {cursor: nextCursor, seenAt, groups, relatedViews}
    },

    /** Count unread notifications for the requesting account. */
    async getUnreadCount({seenAt}: {seenAt?: string}, accessToken: string) {
      const viewer = await viewerFor(c, accessToken)
      if (!viewer.profile) return {count: 0}
      let query =
        `/rest/v1/chapchap_notifications?select=id&recipient_id=eq.${encodeURIComponent(viewer.profile.id)}` +
        '&read_at=is.null'
      if (seenAt) query += `&created_at=gt.${encodeURIComponent(seenAt)}`
      return {count: await requestCount(c, query, accessToken)}
    },

    /** Mark only notifications indexed by `seenAt` as seen. */
    async updateSeen({seenAt}: {seenAt: string}, accessToken: string) {
      const viewer = await viewerFor(c, accessToken)
      if (!viewer.profile) return {}
      await request(
        c,
        `/rest/v1/chapchap_notifications?recipient_id=eq.${encodeURIComponent(viewer.profile.id)}&read_at=is.null&created_at=lte.${encodeURIComponent(seenAt)}`,
        {method: 'PATCH', body: JSON.stringify({read_at: seenAt})},
        accessToken,
      )
      return {}
    },

    /**
     * Read this account's notification preferences.
     *
     * Guests have no profile row and therefore no stored copy: they are answered
     * with the defaults, which is what makes their settings screen render
     * normally and read-only (every write is refused below).
     */
    async getNotificationPreferences(accessToken: string): Promise<{
      preferences: app.bsky.notification.defs.Preferences
    }> {
      const viewer = await viewerFor(c, accessToken)
      if (!viewer.profile) {
        return {preferences: defaultAppNotificationPreferences()}
      }
      const rows = await request<NotificationPreferencesRow[]>(
        c,
        `/rest/v1/chapchap_notification_preferences?select=app_preferences&profile_id=eq.${encodeURIComponent(viewer.profile.id)}&limit=1`,
        {},
        accessToken,
      )
      return {
        preferences: mergeAppNotificationPreferences(
          (rows?.[0]?.app_preferences ??
            {}) as Partial<app.bsky.notification.defs.Preferences>,
          {},
        ),
      }
    },

    /**
     * Apply a partial update to the app notification preferences.
     *
     * `putPreferencesV2` sends only the fields the user touched, so the stored
     * object is merged rather than replaced. The row is created on first write;
     * the upsert header is the same one `putPreferences` needs for the same
     * reason (see the note there).
     */
    async putNotificationPreferences(
      accessToken: string,
      update: Partial<app.bsky.notification.defs.Preferences>,
    ): Promise<{preferences: app.bsky.notification.defs.Preferences}> {
      const viewer = await viewerFor(c, accessToken)
      if (!viewer.profile) {
        // Guest writes are refused by RLS; fail here with the guest wording so
        // the caller shows a legible message instead of a bare 500.
        throw new Error(GUEST_READ_ONLY_MESSAGE)
      }
      const existing = await request<NotificationPreferencesRow[]>(
        c,
        `/rest/v1/chapchap_notification_preferences?select=app_preferences&profile_id=eq.${encodeURIComponent(viewer.profile.id)}&limit=1`,
        {},
        accessToken,
      )
      const merged = mergeAppNotificationPreferences(
        (existing?.[0]?.app_preferences ??
          {}) as Partial<app.bsky.notification.defs.Preferences>,
        update,
      )
      await request(
        c,
        '/rest/v1/chapchap_notification_preferences?on_conflict=profile_id',
        {
          method: 'POST',
          headers: {Prefer: 'resolution=merge-duplicates'},
          body: JSON.stringify([
            {
              profile_id: viewer.profile.id,
              app_preferences: merged,
              updated_at: toDatetimeString(new Date()),
            },
          ]),
        },
        accessToken,
      )
      return {preferences: merged}
    },

    /** Read this account's chat notification preferences (defaults for guests). */
    async getChatNotificationPreferences(accessToken: string): Promise<{
      preferences: chat.bsky.notification.defs.Preferences
    }> {
      const viewer = await viewerFor(c, accessToken)
      if (!viewer.profile) {
        return {preferences: defaultChatNotificationPreferences()}
      }
      const rows = await request<NotificationPreferencesRow[]>(
        c,
        `/rest/v1/chapchap_notification_preferences?select=chat_preferences&profile_id=eq.${encodeURIComponent(viewer.profile.id)}&limit=1`,
        {},
        accessToken,
      )
      return {
        preferences: mergeChatNotificationPreferences(
          (rows?.[0]?.chat_preferences ??
            {}) as Partial<chat.bsky.notification.defs.Preferences>,
          {},
        ),
      }
    },

    /** Apply a partial update to the chat notification preferences. */
    async putChatNotificationPreferences(
      accessToken: string,
      update: Partial<chat.bsky.notification.defs.Preferences>,
    ): Promise<{preferences: chat.bsky.notification.defs.Preferences}> {
      const viewer = await viewerFor(c, accessToken)
      if (!viewer.profile) {
        throw new Error(GUEST_READ_ONLY_MESSAGE)
      }
      const existing = await request<NotificationPreferencesRow[]>(
        c,
        `/rest/v1/chapchap_notification_preferences?select=chat_preferences&profile_id=eq.${encodeURIComponent(viewer.profile.id)}&limit=1`,
        {},
        accessToken,
      )
      const merged = mergeChatNotificationPreferences(
        (existing?.[0]?.chat_preferences ??
          {}) as Partial<chat.bsky.notification.defs.Preferences>,
        update,
      )
      await request(
        c,
        '/rest/v1/chapchap_notification_preferences?on_conflict=profile_id',
        {
          method: 'POST',
          headers: {Prefer: 'resolution=merge-duplicates'},
          body: JSON.stringify([
            {
              profile_id: viewer.profile.id,
              chat_preferences: merged,
              updated_at: toDatetimeString(new Date()),
            },
          ]),
        },
        accessToken,
      )
      return {preferences: merged}
    },

    /**
     * Activity subscriptions ("posts and replies from this account").
     *
     * There is no subscription table: the engine has no activity feed to
     * subscribe to, so an empty list is the truthful answer and the screen
     * renders its normal empty state.
     */
    async listActivitySubscriptions(
      _params: {limit?: number; cursor?: string},
      _accessToken: string,
    ): Promise<{
      subscriptions: app.bsky.actor.defs.ProfileView[]
      cursor?: string
    }> {
      return {subscriptions: []}
    },

    /**
     * Activity subscriptions are not stored, so subscribing is a no-op rather
     * than an error. The dialog's optimistic update then reconciles to the
     * empty list, which is the same state a fresh account sees.
     */
    async putActivitySubscription(
      _params: {
        subject: string
        activitySubscription: app.bsky.notification.defs.ActivitySubscription
      },
      _accessToken: string,
    ): Promise<{
      subject: string
      activitySubscription?: app.bsky.notification.defs.ActivitySubscription
    }> {
      return {subject: _params.subject}
    },

    /** Hydrate a list of posts by AT-URI. */
    async getPosts({uris}: {uris: string[]}, accessToken: string) {
      if (!uris.length) return {posts: [] as app.bsky.feed.defs.PostView[]}
      const viewer = await viewerFor(c, accessToken)
      const viewerDid = didForUser(viewer.userId)
      const rkeys = uris.map(u => u.split('/').pop()!).filter(Boolean)
      const filter = rkeys
        .map(id => `id=eq.${encodeURIComponent(id)}`)
        .join(' or ')
      const rows = await request<PostRow[]>(
        c,
        `/rest/v1/chapchap_posts?select=*&filter=${encodeURIComponent(filter)}&order=created_at.desc`,
        {},
        accessToken,
      )
      const byId = new Map((rows || []).map(r => [r.id, r]))
      const authorIds = new Set((rows || []).map(r => r.author_id))
      const authors = authorIds.size
        ? await request<ProfileRow[]>(
            c,
            `/rest/v1/chapchap_profiles?select=*&id=in.(${Array.from(authorIds).map(encodeURIComponent).join(',')})`,
            {},
            accessToken,
          )
        : []
      const byAuthor = new Map((authors || []).map(a => [a.id, a]))
      const ctx = await viewerReactions(
        c,
        viewer,
        accessToken,
        viewerDid,
        (rows || []).map(row => row.id),
      )
      const posts: app.bsky.feed.defs.PostView[] = []
      for (const uri of uris) {
        const rkey = uri.split('/').pop()!
        const row = byId.get(rkey)
        if (!row) continue
        const author = byAuthor.get(row.author_id)
        if (!author) continue
        posts.push(await postView(c, row, author, ctx, accessToken))
      }
      return {posts}
    },

    /** Get metadata for a single ChapChap-owned feed generator. */
    async getFeedGenerator({feed}: {feed: string}, _accessToken?: string) {
      const [view] = await engineGetFeedGenerators([feed])
      if (!view) throw new Error('NotFound')
      return {view}
    },

    /** Get metadata for a list of feed generators. */
    async getFeedGenerators({feeds}: {feeds: string[]}, _accessToken?: string) {
      const views = await engineGetFeedGenerators(feeds)
      return {feeds: views}
    },

    /** Get the requesting account's home timeline (reverse chronological). */
    async getTimeline(
      {
        limit = 50,
        cursor,
        since,
      }: {limit?: number; cursor?: string; since?: string} = {},
      accessToken: string,
    ) {
      const viewer = await viewerFor(c, accessToken)
      const viewerDid = didForUser(viewer.userId)
      // Following is intentionally different from All Naalya: the database
      // applies auth.uid() plus the viewer's follows under RLS, without an
      // unbounded author-id list in the request URL. The tuple cursor keeps
      // posts sharing a timestamp from being skipped between pages.
      const cursorParts = cursor?.split('|')
      const cursorCreatedAt = cursorParts?.[0]
      const cursorId = cursorParts?.[1]
      const pageLimit = Math.min(Math.max(limit, 1), 100)
      const rows = await request<PostRow[]>(
        c,
        '/rest/v1/rpc/chapchap_following_posts',
        {
          method: 'POST',
          body: JSON.stringify({
            p_limit: pageLimit,
            p_cursor_created_at: cursorCreatedAt ?? null,
            p_cursor_id: cursorId ?? null,
            p_since_created_at: since ?? null,
          }),
        },
        accessToken,
      )
      const nextRow =
        rows.length === pageLimit ? rows[rows.length - 1] : undefined
      const nextCursor = nextRow
        ? `${nextRow.created_at}|${nextRow.id}`
        : undefined
      const authorIds2 = new Set((rows || []).map(r => r.author_id))
      const authors = authorIds2.size
        ? await request<ProfileRow[]>(
            c,
            `/rest/v1/chapchap_profiles?select=*&id=in.(${Array.from(authorIds2).map(encodeURIComponent).join(',')})`,
            {},
            accessToken,
          )
        : []
      const byAuthor = new Map((authors || []).map(a => [a.id, a]))
      const ctx = await viewerReactions(
        c,
        viewer,
        accessToken,
        viewerDid,
        (rows || []).map(row => row.id),
      )
      const feed = (
        await postViewsFor(c, rows || [], byAuthor, ctx, accessToken)
      ).map(post => ({post}))
      return {feed, cursor: nextCursor, startCursor: feed[0]?.post.uri}
    },

    /** Get a hydrated custom feed by generator URI. */
    async getFeed(
      {
        feed,
        limit = 50,
        cursor,
      }: {feed: string; limit?: number; cursor?: string},
      accessToken: string,
    ) {
      const viewer = await viewerFor(c, accessToken)
      const viewerDid = didForUser(viewer.userId)
      const isNetwork = feed === feedUri('all-naalya')
      const isCampus = feed === feedUri('my-campus')
      const topic =
        feed === feedUri('official-notices')
          ? 'announcements'
          : feed === feedUri('uneb-study-vault')
            ? 'studytips'
            : undefined
      let query = `/rest/v1/chapchap_posts?select=*&order=created_at.desc&limit=${limit}`
      if (isCampus || isNetwork) {
        const schoolId =
          viewer.profile?.school_id ??
          (await networkProfiles(c, accessToken)).rows[0]?.school_id
        if (!schoolId) return {feed: [], cursor: undefined}
        // PostgREST joins authors in the database instead of materializing a
        // campus-sized `author_id=in.(...)` list in the request URL.
        query = `/rest/v1/chapchap_posts?select=*,chapchap_profiles!inner(school_id)&chapchap_profiles.school_id=eq.${encodeURIComponent(schoolId)}&order=created_at.desc&limit=${limit}`
      } else if (topic) {
        query += `&feed_topic=eq.${encodeURIComponent(topic)}`
      }
      if (cursor) query += `&created_at=lt.${encodeURIComponent(cursor)}`
      const rows = await request<PostRow[]>(c, query, {}, accessToken)
      const nextCursor =
        rows.length === limit
          ? (rows[rows.length - 1]?.created_at ?? undefined)
          : undefined
      const byId = new Map((rows || []).map(r => [r.id, r]))
      const authorIds = new Set((rows || []).map(r => r.author_id))
      const authors = authorIds.size
        ? await request<ProfileRow[]>(
            c,
            `/rest/v1/chapchap_profiles?select=*&id=in.(${Array.from(authorIds).map(encodeURIComponent).join(',')})`,
            {},
            accessToken,
          )
        : []
      const byAuthor = new Map((authors || []).map(a => [a.id, a]))
      const ctx = await viewerReactions(
        c,
        viewer,
        accessToken,
        viewerDid,
        (rows || []).map(row => row.id),
      )
      const feedPosts = (
        await postViewsFor(c, rows || [], byAuthor, ctx, accessToken)
      ).map(post => ({post}))
      return {feed: feedPosts, cursor: nextCursor}
    },

    /** Get an author's post feed. `actor` is a handle. */
    async getAuthorFeed(
      {
        actor,
        limit = 50,
        cursor,
        filter = 'posts_with_replies',
        includePins = false,
      }: {
        actor: string
        limit?: number
        cursor?: string
        filter?: string
        includePins?: boolean
      },
      accessToken: string,
    ) {
      /*
       * `actor` is an "at-identifier": the profile screen passes the account's
       * DID (`author|${profile.did}|...`), while other callers pass a handle.
       *
       * This used to query `handle=eq.${actor}` only. A DID therefore matched no
       * row, the method threw `Actor not found`, and because the screen had
       * already rendered the header from `getProfile` - which resolves either
       * form - the failure only showed up as permanently empty Posts, Replies,
       * Media and Likes tabs. Resolve both forms here, the way `getProfile`
       * does.
       */
      const viewer = await viewerFor(c, accessToken)
      const viewerDid = didForUser(viewer.userId)
      // A guest has no posts of its own, so its author feed is simply empty
      // rather than an "actor not found" error.
      if (viewer.isGuest && (actor === GUEST_HANDLE || actor === viewerDid))
        return {feed: [], cursor: undefined}
      const target = await profileForIdentifier(c, accessToken, actor)
      if (!target) throw new Error('Actor not found')

      let query = `/rest/v1/chapchap_posts?select=*&author_id=eq.${encodeURIComponent(target.id)}&order=created_at.desc&limit=${limit}`
      /*
       * `filter` follows the lexicon's `getAuthorFeed` enum:
       *
       * - `posts_with_replies`     posts and replies (the default)
       * - `posts_no_replies`       top-level posts only
       * - `posts_and_replies_only` replies only - the Replies tab
       * - `posts_with_media`       posts with an image embed - the Media tab
       * - `posts_and_author_threads` posts plus the author's own thread replies
       * - `posts_with_video`       posts with a video embed, which this build
       *                            never produces; answered as empty rather than
       *                            as every post, which is what treating it as an
       *                            unknown filter did
       *
       * The distinction only exists at this level for the two that a column can
       * answer (`no_replies` / `and_replies_only`). The embed-based ones need the
       * record, so they are filtered after the read - but paged *before* it, so a
       * page is not silently emptied by post-filtering.
       */
      if (filter === 'posts_no_replies') {
        query += `&reply_to_id=is.null&root_id=is.null`
      } else if (filter === 'posts_and_replies_only') {
        query += `&reply_to_id=not.is.null`
      } else if (filter === 'posts_with_video') {
        // No video upload path exists in this build; the tab is hidden, but a
        // direct call must not read as "every post".
        return {feed: [], cursor: undefined}
      }
      if (cursor) query += `&created_at=lt.${encodeURIComponent(cursor)}`

      const wantsMedia = filter === 'posts_with_media'
      const wantsAuthorThreads = filter === 'posts_and_author_threads'
      /*
       * Roots of threads the author started, grown as pages are read. Seeded with
       * every id seen so a post that is its own root qualifies immediately.
       */
      const authorPostIds = new Set<string>()
      /*
       * Over-fetch when the filter is applied in memory: filtering after the
       * page was cut can return zero rows for a page that has matches further
       * down, which is what an "empty but loading" tab looks like. Ask for a
       * page big enough to fill the requested one in the common case, and let
       * the cursor walk backwards through `created_at`.
       */
      const pageSize =
        wantsMedia || wantsAuthorThreads
          ? Math.min(Math.max(limit, 1) * 4, 200)
          : limit
      const fetchQuery = query.replace(`limit=${limit}`, `limit=${pageSize}`)
      const feed: app.bsky.feed.defs.FeedViewPost[] = []
      let posts: PostRow[] | undefined
      let lastCreatedAt: string | undefined
      /*
       * Walk pages until the requested count is filled or the author's posts run
       * out. Bounded so a pathological filter cannot loop forever.
       */
      for (let page = 0; page < 10; page++) {
        posts = await request<PostRow[]>(
          c,
          page === 0
            ? fetchQuery
            : `${fetchQuery}&created_at=lt.${encodeURIComponent(lastCreatedAt ?? '')}`,
          {},
          accessToken,
        )
        const rows = posts || []
        if (!rows.length) break
        const ctx = await viewerReactions(
          c,
          viewer,
          accessToken,
          viewerDid,
          rows.map(row => row.id),
        )
        lastCreatedAt = rows[rows.length - 1]?.created_at
        for (const row of rows) {
          if (wantsAuthorThreads) authorPostIds.add(row.id)
          if (feed.length >= limit) break
          if (wantsMedia && !hasImageEmbed(row)) continue
          if (wantsAuthorThreads && !isAuthorThreadPost(row, authorPostIds)) {
            continue
          }
          feed.push({post: await postView(c, row, target, ctx, accessToken)})
        }
        if (feed.length >= limit || rows.length < pageSize) break
        if (!lastCreatedAt) break
      }
      /*
       * The cursor is the `created_at` of the oldest row already returned, so the
       * next page continues strictly older. It is only emitted when the feed can
       * still grow - either the requested page filled up, or the source page did
       * and there may be more behind it. An exhausted read returns no cursor,
       * which is what stops the caller paging through an empty tail forever.
       */
      const sourceExhausted = !posts || posts.length < pageSize
      const more = feed.length >= limit || !sourceExhausted
      const cursorOut = more && lastCreatedAt ? lastCreatedAt : undefined
      return {
        feed,
        cursor: cursorOut,
      }
    },

    /**
     * `app.bsky.feed.getActorLikes` - the posts an actor liked, newest like
     * first, as a feed of `FeedViewPost`s.
     *
     * The Likes tab used to answer 501 `MethodNotImplemented`, so it showed its
     * skeleton and then stayed empty forever. There is no "liked by actor" view
     * in PostgREST without a join, so this reads the like rows and then the posts
     * they point at, in the same order.
     *
     * Scoping: the like rows are read through RLS, and the posts are read with
     * the same viewer token every other read uses, so a like on a post outside
     * the caller's network simply drops out at the second read. That keeps the
     * tab consistent with the rest of the app rather than leaking a post the feed
     * would refuse to show.
     *
     * Guests have no likes of their own and cannot have any; like the author
     * feed, that is an empty page rather than an error. Another actor's likes are
     * readable exactly when RLS lets their like rows be read.
     */
    async getActorLikes(
      {
        actor,
        limit = 50,
        cursor,
      }: {actor: string; limit?: number; cursor?: string},
      accessToken: string,
    ) {
      const viewer = await viewerFor(c, accessToken)
      const viewerDid = didForUser(viewer.userId)
      if (viewer.isGuest && (actor === GUEST_HANDLE || actor === viewerDid)) {
        return {feed: [] as app.bsky.feed.defs.FeedViewPost[]}
      }
      const target = await profileForIdentifier(c, accessToken, actor)
      if (!target) throw new Error('Actor not found')

      /*
       * Newest like first. `created_at` is the like time, which is the order the
       * tab is meant to show; the post's own timestamp is unrelated.
       */
      let likeQuery = `/rest/v1/chapchap_post_likes?select=post_id,created_at&actor_id=eq.${encodeURIComponent(
        target.id,
      )}&order=created_at.desc&limit=${limit}`
      if (cursor) {
        likeQuery += `&created_at=lt.${encodeURIComponent(cursor)}`
      }
      const likes = await request<{post_id: string; created_at: string}[]>(
        c,
        likeQuery,
        {},
        accessToken,
      )
      const ordered = likes || []
      if (!ordered.length) {
        return {feed: [] as app.bsky.feed.defs.FeedViewPost[]}
      }

      const postIds = Array.from(
        new Set(ordered.map(row => row.post_id).filter(Boolean)),
      )
      const posts = await request<PostRow[]>(
        c,
        `/rest/v1/chapchap_posts?select=*&id=in.(${postIds
          .map(encodeURIComponent)
          .join(',')})`,
        {},
        accessToken,
      )
      const byPost = new Map((posts || []).map(row => [row.id, row]))
      const authorIds = Array.from(
        new Set((posts || []).map(row => row.author_id)),
      )
      const authors = authorIds.length
        ? await request<ProfileRow[]>(
            c,
            `/rest/v1/chapchap_profiles?select=*&id=in.(${authorIds
              .map(encodeURIComponent)
              .join(',')})`,
            {},
            accessToken,
          )
        : []
      const byAuthor = new Map((authors || []).map(row => [row.id, row]))
      const ctx = await viewerReactions(
        c,
        viewer,
        accessToken,
        viewerDid,
        postIds,
      )

      const feed: app.bsky.feed.defs.FeedViewPost[] = []
      for (const like of ordered) {
        const row = byPost.get(like.post_id)
        const author = row ? byAuthor.get(row.author_id) : undefined
        // A post the viewer may not read drops out here rather than rendering as
        // a hole; the like still counts toward the page so the cursor stays
        // aligned with the like rows.
        if (!row || !author) continue
        feed.push({post: await postView(c, row, author, ctx, accessToken)})
      }
      return {
        feed,
        cursor:
          ordered.length === limit
            ? (ordered[ordered.length - 1]?.created_at ?? undefined)
            : undefined,
      }
    },

    /** Get a post thread. */
    async getPostThread(
      {
        uri,
        depth = 6,
        parentHeight = 80,
      }: {uri: string; depth?: number; parentHeight?: number},
      accessToken: string,
    ) {
      const viewer = await viewerFor(c, accessToken)
      const viewerDid = didForUser(viewer.userId)
      const rkey = uri.split('/').pop()!
      const rows = await request<PostRow[]>(
        c,
        `/rest/v1/chapchap_posts?select=*&id=eq.${encodeURIComponent(rkey)}&limit=1`,
        {},
        accessToken,
      )
      if (!rows?.[0]) throw new Error('NotFound')
      const root = rows[0]
      const authorRows = await request<ProfileRow[]>(
        c,
        `/rest/v1/chapchap_profiles?select=*&id=eq.${encodeURIComponent(root.author_id)}&limit=1`,
        {},
        accessToken,
      )
      if (!authorRows?.[0]) throw new Error('NotFound')
      const ctx: PostViewContext = {
        viewerDid,
        likesByPost: new Map(),
        repostsByPost: new Map(),
      }
      const thread: app.bsky.feed.defs.ThreadViewPost = {
        $type: 'app.bsky.feed.defs#threadViewPost' as const,
        post: await postView(c, root, authorRows[0], ctx, accessToken),
        parent: undefined,
        replies: [],
      }
      return {thread}
    },

    /** Create a supported repo record and return its URI and CID. */
    async createRecord(
      {
        repo,
        collection,
        record,
        rkey,
      }: {
        repo?: string
        collection: ChapchapCollection
        record: unknown
        rkey?: string
      },
      accessToken: string,
    ) {
      const profile = await profileForUser(c, accessToken)
      if (
        repo &&
        repo !== didForUser(profile.id) &&
        repo !== profile.handle &&
        repo !== 'self'
      ) {
        throw new Error('Cannot write to another repository')
      }
      const authorDid = didForUser(profile.id)
      const id =
        collection === COLLECTIONS.chatDeclaration
          ? 'self'
          : (rkey ??
            (collection === COLLECTIONS.block
              ? TID.nextStr()
              : crypto.randomUUID()))
      if (collection === COLLECTIONS.block && !isValidTid(id)) {
        throw new Error('CHAPCHAP_CHAT_INVALID_REQUEST')
      }
      const now = toDatetimeString(new Date())

      if (collection === COLLECTIONS.post) {
        const postRecord = record as app.bsky.feed.post.Main
        const fullRecord = {
          ...postRecord,
          createdAt: postRecord.createdAt || now,
        }
        const {rootId, parentId} = replyIds(fullRecord.reply)
        const quoteId = quotePostId(fullRecord.embed)
        const requestedTopic = (
          fullRecord as app.bsky.feed.post.Main & {
            feed_topic?: unknown
          }
        ).feed_topic
        const feedTopic =
          requestedTopic === 'announcements' || requestedTopic === 'studytips'
            ? requestedTopic
            : 'general'
        // `feed_topic` is an engine-owned column, not an AT Protocol post
        // lexicon field. Strip the composer transport field before persisting
        // or returning the record/CID to clients.
        const storedRecord = {
          ...fullRecord,
        } as app.bsky.feed.post.Main & {feed_topic?: unknown}
        delete storedRecord.feed_topic

        // Resolve reply/quote targets before insertion, so invalid references
        // cannot leave an orphan post behind.
        let parentAuthorId: string | null = null
        if (parentId) {
          const parent = await request<{author_id: string}[]>(
            c,
            `/rest/v1/chapchap_posts?select=author_id&id=eq.${encodeURIComponent(parentId)}&limit=1`,
            {},
            accessToken,
          )
          if (!parent?.[0]) throw new Error('Reply parent post not found')
          parentAuthorId = parent[0].author_id
        }
        let quoteAuthorId: string | null = null
        if (quoteId) {
          const quoted = await request<{author_id: string}[]>(
            c,
            `/rest/v1/chapchap_posts?select=author_id&id=eq.${encodeURIComponent(quoteId)}&limit=1`,
            {},
            accessToken,
          )
          if (!quoted?.[0]) throw new Error('Quoted post not found')
          quoteAuthorId = quoted[0].author_id
        }

        await request(
          c,
          `/rest/v1/chapchap_posts?on_conflict=id`,
          {
            method: 'POST',
            /*
             * `ignore-duplicates`, not `merge-duplicates`.
             *
             * `on_conflict=id` only names the conflict target; the resolution
             * header decides what happens on a conflict. merge-duplicates
             * becomes `ON CONFLICT DO UPDATE`, and 001 grants UPDATE on posts
             * for a *column subset* only (body, feed_topic, quote_id, record,
             * reply_to_id, root_id) - `author_id` is not in it, so PostgREST's
             * generated `author_id = excluded.author_id` was refused 42501 and
             * every post failed to publish. `DO NOTHING` needs only INSERT.
             *
             * The retry case it protects is unchanged: `id` is the client's
             * rkey (or a uuid generated once per call), so a retried
             * `createRecord` for the same record leaves the first row alone
             * instead of raising 23505 or inserting a duplicate.
             */
            headers: {Prefer: 'resolution=ignore-duplicates'},
            body: JSON.stringify([
              {
                id,
                author_id: profile.id,
                body: fullRecord.text || '',
                text: fullRecord.text || '',
                record: storedRecord,
                feed_topic: feedTopic,
                root_id: rootId,
                reply_to_id: parentId,
                quote_id: quoteId,
                // Counters are owned by the triggers in migration 013; writing
                // them from here was both denied by the column grants and wrong
                // under concurrency.
                created_at: fullRecord.createdAt,
              },
            ]),
          },
          accessToken,
        )

        const uri = `at://${authorDid}/app.bsky.feed.post/${id}`
        const alreadyNotified = new Set<string>()
        if (parentId && parentAuthorId) {
          await notifyBestEffort(c, accessToken, {
            recipientId: parentAuthorId,
            actorId: profile.id,
            postId: id,
            kind: 'reply',
            notificationUri: uri,
            record: storedRecord,
            reasonSubject: `at://${didForUser(parentAuthorId)}/app.bsky.feed.post/${parentId}`,
          })
          alreadyNotified.add(parentAuthorId)
        }
        if (quoteId && quoteAuthorId && !alreadyNotified.has(quoteAuthorId)) {
          await notifyBestEffort(c, accessToken, {
            recipientId: quoteAuthorId,
            actorId: profile.id,
            postId: id,
            kind: 'quote',
            notificationUri: uri,
            record: storedRecord,
            reasonSubject: `at://${didForUser(quoteAuthorId)}/app.bsky.feed.post/${quoteId}`,
          })
          alreadyNotified.add(quoteAuthorId)
        }
        const mentioned = mentionDids(fullRecord)
        if (mentioned.length) {
          let networkRows: ProfileRow[] = []
          try {
            const result = await networkProfiles(c, accessToken)
            networkRows = result.rows
          } catch (error) {
            // Recipient resolution also happens after the post commits.
            logger.warn('ChapChap notification recipient lookup skipped', {
              outcome: 'skipped',
              kind: 'mention',
              actorId: profile.id,
              recipientId: null,
              code: error instanceof ChapchapRequestError ? error.code : null,
              status:
                error instanceof ChapchapRequestError ? error.status : null,
            })
          }
          const byDid = new Map<string, ProfileRow>(
            networkRows.map(row => [didForUser(row.id), row]),
          )
          for (const mentionedDid of mentioned) {
            const recipient = byDid.get(mentionedDid)
            if (!recipient || alreadyNotified.has(recipient.id)) continue
            await notifyBestEffort(c, accessToken, {
              recipientId: recipient.id,
              actorId: profile.id,
              postId: id,
              kind: 'mention',
              notificationUri: uri,
              record: storedRecord,
              reasonSubject: parentId
                ? `at://${parentAuthorId ? didForUser(parentAuthorId) : authorDid}/app.bsky.feed.post/${parentId}`
                : null,
            })
            alreadyNotified.add(recipient.id)
          }
        }
        return {uri, cid: await cidFor(storedRecord)}
      }

      if (collection === COLLECTIONS.like) {
        const like = record as {subject: unknown; createdAt?: string}
        const postId = subjectRefId(like.subject)
        if (!postId) throw new Error('Invalid like subject')
        const targetRows = await request<{author_id: string}[]>(
          c,
          `/rest/v1/chapchap_posts?select=author_id&id=eq.${encodeURIComponent(postId)}&limit=1`,
          {},
          accessToken,
        )
        const target = targetRows?.[0]
        if (!target) throw new Error('NotFound')
        const fullLike = {
          ...like,
          $type: 'app.bsky.feed.like',
          createdAt: like.createdAt || now,
        }
        try {
          app.bsky.feed.like.$validate(fullLike)
        } catch {
          throw new Error('Invalid like subject')
        }
        await request(
          c,
          `/rest/v1/chapchap_post_likes?on_conflict=actor_id,post_id`,
          {
            method: 'POST',
            /*
             * `ignore-duplicates`, not `merge-duplicates`. 001 grants INSERT
             * and DELETE on likes and no UPDATE, so `ON CONFLICT DO UPDATE`
             * (which is what merge-duplicates becomes) is refused 42501 and
             * every like failed. `DO NOTHING` needs only INSERT, and a re-like
             * is a no-op instead of a 23505.
             */
            headers: {Prefer: 'resolution=ignore-duplicates'},
            body: JSON.stringify([
              {
                actor_id: profile.id,
                post_id: postId,
                created_at: fullLike.createdAt,
              },
            ]),
          },
          accessToken,
        )
        /*
         * The rkey must be the *target post id*, not a random uuid.
         *
         * `deleteRecord` for a like filters `actor_id = me AND post_id = <rkey>`
         * - the rkey is the only thing it has to identify the row by. A uuid
         * matched nothing, so an immediate unlike deleted zero rows and
         * reported success. Using the post id makes create -> delete symmetric,
         * which is the atproto contract for a record that is identified by its
         * subject (and matches how `viewer.like` URIs are already built).
         */
        const uri = `at://${authorDid}/app.bsky.feed.like/${postId}`
        await notifyBestEffort(c, accessToken, {
          recipientId: target.author_id,
          actorId: profile.id,
          postId,
          kind: 'like',
          notificationUri: uri,
          record: fullLike,
          reasonSubject: `at://${didForUser(target.author_id)}/app.bsky.feed.post/${postId}`,
        })
        return {uri, cid: await cidFor(fullLike)}
      }

      if (collection === COLLECTIONS.repost) {
        const repost = record as {subject: unknown; createdAt?: string}
        const postId = subjectRefId(repost.subject)
        if (!postId) throw new Error('Invalid repost subject')
        const targetRows = await request<{author_id: string}[]>(
          c,
          `/rest/v1/chapchap_posts?select=author_id&id=eq.${encodeURIComponent(postId)}&limit=1`,
          {},
          accessToken,
        )
        const target = targetRows?.[0]
        if (!target) throw new Error('NotFound')
        const fullRepost = {
          ...repost,
          $type: 'app.bsky.feed.repost',
          createdAt: repost.createdAt || now,
        }
        try {
          app.bsky.feed.repost.$validate(fullRepost)
        } catch {
          throw new Error('Invalid repost subject')
        }
        await request(
          c,
          `/rest/v1/chapchap_post_reposts?on_conflict=actor_id,post_id`,
          {
            method: 'POST',
            // See the like above: no UPDATE grant on reposts either.
            headers: {Prefer: 'resolution=ignore-duplicates'},
            body: JSON.stringify([
              {
                actor_id: profile.id,
                post_id: postId,
                created_at: fullRepost.createdAt,
              },
            ]),
          },
          accessToken,
        )
        // See the like above: the rkey is the target post id.
        const uri = `at://${authorDid}/app.bsky.feed.repost/${postId}`
        await notifyBestEffort(c, accessToken, {
          recipientId: target.author_id,
          actorId: profile.id,
          postId,
          kind: 'repost',
          notificationUri: uri,
          record: fullRepost,
          reasonSubject: `at://${didForUser(target.author_id)}/app.bsky.feed.post/${postId}`,
        })
        return {uri, cid: await cidFor(fullRepost)}
      }

      if (collection === COLLECTIONS.follow) {
        const follow = record as {subject: string; createdAt?: string}
        const {rows: profiles} = await networkProfiles(c, accessToken)
        const target = resolveActor(follow.subject, profiles)
        if (!target) throw new Error('NotFound')
        const fullFollow = {
          ...follow,
          $type: 'app.bsky.graph.follow',
          subject: didForUser(target.id),
          createdAt: follow.createdAt || now,
        }
        try {
          app.bsky.graph.follow.$validate(fullFollow)
        } catch {
          throw new Error('Invalid follow subject')
        }
        await request(
          c,
          `/rest/v1/chapchap_follows?on_conflict=follower_id,followed_id`,
          {
            method: 'POST',
            // See the like above: no UPDATE grant on follows either.
            headers: {Prefer: 'resolution=ignore-duplicates'},
            body: JSON.stringify([
              {
                follower_id: profile.id,
                followed_id: target.id,
                created_at: fullFollow.createdAt,
              },
            ]),
          },
          accessToken,
        )
        // See the like above: the rkey is the followed profile's id, which is
        // what `deleteRecord` filters `followed_id` by.
        const uri = `at://${authorDid}/app.bsky.graph.follow/${target.id}`
        await notifyBestEffort(c, accessToken, {
          recipientId: target.id,
          actorId: profile.id,
          postId: null,
          kind: 'follow',
          notificationUri: uri,
          record: fullFollow,
          reasonSubject: null,
        })
        return {uri, cid: await cidFor(fullFollow)}
      }

      if (collection === COLLECTIONS.chatDeclaration) {
        if (rkey && rkey !== 'self') {
          throw new Error('CHAPCHAP_CHAT_INVALID_REQUEST')
        }
        const declaration = validateChatDeclaration(record)
        await request(
          c,
          '/rest/v1/rpc/chapchap_chat_put_declaration',
          {
            method: 'POST',
            body: JSON.stringify({
              p_allow_incoming: declaration.allowIncoming,
              p_allow_group_invites: declaration.allowGroupInvites ?? null,
            }),
          },
          accessToken,
        )
        const uri = `at://${authorDid}/chat.bsky.actor.declaration/self`
        return {uri, cid: await cidFor(declaration)}
      }

      if (collection === COLLECTIONS.block) {
        const fullRecord = validateBlockRecord(record, now)
        const {rows} = await networkProfiles(c, accessToken)
        const target = resolveActor(fullRecord.subject, rows)
        if (!target || target.school_id !== profile.school_id) {
          throw new Error('CHAPCHAP_CHAT_RECIPIENT_NOT_FOUND')
        }
        await request(
          c,
          '/rest/v1/rpc/chapchap_block_actor',
          {
            method: 'POST',
            body: JSON.stringify({
              p_target: target.id,
              p_rkey: id,
              p_created_at: fullRecord.createdAt,
            }),
          },
          accessToken,
        )
        const uri = `at://${authorDid}/app.bsky.graph.block/${id}`
        return {uri, cid: await cidFor(fullRecord)}
      }

      if (collection === COLLECTIONS.profile) {
        await writeProfileRow(c, accessToken, profile, record)
        const uri = `at://${authorDid}/app.bsky.actor.profile/self`
        return {uri, cid: await cidFor(record)}
      }

      throw new Error(`Unsupported collection: ${collection}`)
    },

    /**
     * Read the owner's profile or self-keyed chat declaration record. Posts
     * are rows in `chapchap_posts` and are read through feed endpoints; other
     * collections answer NotFound, which lets the client treat a missing
     * declaration on a fresh account as an unset preference.
     */
    async getRecord(
      {
        repo,
        collection,
        rkey,
      }: {
        repo?: string
        collection: string
        rkey: string
      },
      accessToken: string,
    ) {
      if (
        collection !== COLLECTIONS.chatDeclaration &&
        collection !== COLLECTIONS.profile
      ) {
        throw new Error('NotFound')
      }
      const profile = await profileForUser(c, accessToken)
      if (
        repo &&
        repo !== didForUser(profile.id) &&
        repo !== profile.handle &&
        repo !== 'self'
      ) {
        throw new Error('NotFound')
      }
      if (collection === COLLECTIONS.chatDeclaration) {
        if (rkey !== 'self') throw new Error('NotFound')
        const declarations = await chatDeclarationsFor(c, accessToken, [
          profile.id,
        ])
        const declaration = declarations.get(profile.id)
        if (!declaration) throw new Error('NotFound')
        const value: chat.bsky.actor.declaration.Main = {
          $type: 'chat.bsky.actor.declaration',
          allowIncoming: declaration.allow_incoming,
          allowGroupInvites: declaration.allow_group_invites ?? undefined,
        }
        const uri = `at://${didForUser(profile.id)}/chat.bsky.actor.declaration/self`
        return {uri, cid: await cidFor(value), value}
      }
      const rows = await request<ProfileRow[]>(
        c,
        `/rest/v1/chapchap_profiles?select=*&id=eq.${encodeURIComponent(
          profile.id,
        )}&limit=1`,
        {},
        accessToken,
      )
      const row = rows?.[0]
      if (!row) throw new Error('NotFound')
      const value = await profileRecordFor(c, accessToken, row)
      const uri = `at://${didForUser(row.id)}/app.bsky.actor.profile/${rkey || 'self'}`
      return {uri, cid: await cidFor(value), value}
    },

    /** Delete a record owned by the current user. */
    async deleteRecord(
      {
        repo,
        collection,
        rkey,
      }: {
        repo?: string
        collection: ChapchapCollection
        rkey: string
      },
      accessToken: string,
    ) {
      const profile = await profileForUser(c, accessToken)
      /*
       * A delete normally names the caller's own repo, but the atproto clients
       * derive `repo` from the record URI - and `@bsky/sdk`'s `deleteFollow`
       * builds that URI from the *subject's* did (`at://<followed>/app.bsky.graph.follow/<rkey>`).
       * The follow row is still the caller's own (`follower_id`), so the write is
       * authorized by the row, not by the repo string. Accepting any repo here is
       * therefore safe: every branch below filters on the caller's own id, and a
       * mismatched repo would simply match nothing.
       *
       * Rejecting it made Unfollow fail every time with "Cannot write to another
       * repository", which surfaced as the generic error toast.
       */
      if (collection === COLLECTIONS.chatDeclaration) {
        if (
          repo &&
          repo !== didForUser(profile.id) &&
          repo !== profile.handle
        ) {
          throw new Error('Cannot write to another repository')
        }
        if (rkey !== 'self') throw new Error('CHAPCHAP_CHAT_INVALID_REQUEST')
        await request(
          c,
          '/rest/v1/rpc/chapchap_chat_delete_declaration',
          {method: 'POST', body: '{}'},
          accessToken,
        )
        return {}
      }
      if (collection === COLLECTIONS.block) {
        await request(
          c,
          '/rest/v1/rpc/chapchap_unblock_actor',
          {method: 'POST', body: JSON.stringify({p_rkey: rkey})},
          accessToken,
        )
        return {}
      }
      let path: string
      let candidateBlobPaths: string[] = []
      if (collection === COLLECTIONS.post) {
        path = `/rest/v1/chapchap_posts?id=eq.${encodeURIComponent(rkey)}&author_id=eq.${encodeURIComponent(profile.id)}`
        const posts = await request<{record: unknown}[]>(
          c,
          `/rest/v1/chapchap_posts?select=record&id=eq.${encodeURIComponent(rkey)}&author_id=eq.${encodeURIComponent(profile.id)}&limit=1`,
          {},
          accessToken,
        )
        const digests = postBlobDigests(posts?.[0]?.record)
        for (const digest of digests) {
          const blobPath = await findBlobPath(
            c,
            accessToken,
            profile.id,
            digest,
          )
          if (blobPath) candidateBlobPaths.push(blobPath)
        }
      } else if (collection === COLLECTIONS.like) {
        path = `/rest/v1/chapchap_post_likes?actor_id=eq.${encodeURIComponent(profile.id)}&post_id=eq.${encodeURIComponent(rkey)}`
      } else if (collection === COLLECTIONS.repost) {
        path = `/rest/v1/chapchap_post_reposts?actor_id=eq.${encodeURIComponent(profile.id)}&post_id=eq.${encodeURIComponent(rkey)}`
      } else if (collection === COLLECTIONS.follow) {
        path = `/rest/v1/chapchap_follows?follower_id=eq.${encodeURIComponent(profile.id)}&followed_id=eq.${encodeURIComponent(rkey)}`
      } else {
        throw new Error(`Unsupported collection: ${collection}`)
      }
      await request(c, path, {method: 'DELETE'}, accessToken)
      for (const blobPath of candidateBlobPaths) {
        try {
          await request(
            c,
            '/rest/v1/rpc/chapchap_delete_unreferenced_blob',
            {
              method: 'POST',
              body: JSON.stringify({p_path: blobPath}),
            },
            accessToken,
          )
        } catch {
          // The post deletion already committed. Leave an orphan for a later
          // cleanup rather than reporting a failed delete that cannot be undone.
          logger.warn('ChapChap post blob cleanup skipped')
        }
      }
      return {}
    },

    /** Replace a post, profile, or self-keyed chat declaration record. */
    async putRecord(
      {
        repo,
        collection,
        rkey,
        record,
      }: {
        repo?: string
        collection:
          | typeof COLLECTIONS.post
          | typeof COLLECTIONS.profile
          | typeof COLLECTIONS.chatDeclaration
        rkey: string
        record: unknown
      },
      accessToken: string,
    ) {
      const profile = await profileForUser(c, accessToken)
      // Writes are always to the caller's own repo. `repo` arrives in every
      // com.atproto.repo.putRecord call; a mismatch is a client error, not
      // something to quietly redirect at the caller.
      if (
        repo &&
        repo !== didForUser(profile.id) &&
        repo !== profile.handle &&
        repo !== 'self'
      ) {
        throw new Error('Cannot write to another repository')
      }
      if (collection === COLLECTIONS.chatDeclaration) {
        if (rkey !== 'self') throw new Error('CHAPCHAP_CHAT_INVALID_REQUEST')
        const declaration = validateChatDeclaration(record)
        await request(
          c,
          '/rest/v1/rpc/chapchap_chat_put_declaration',
          {
            method: 'POST',
            body: JSON.stringify({
              p_allow_incoming: declaration.allowIncoming,
              p_allow_group_invites: declaration.allowGroupInvites ?? null,
            }),
          },
          accessToken,
        )
        return {
          uri: `at://${didForUser(profile.id)}/chat.bsky.actor.declaration/self`,
          cid: await cidFor(declaration),
        }
      }
      if (collection === COLLECTIONS.profile) {
        await writeProfileRow(c, accessToken, profile, record)
        return {
          uri: `at://${didForUser(profile.id)}/app.bsky.actor.profile/${rkey || 'self'}`,
          cid: await cidFor(record),
        }
      }
      const postRecord = record as app.bsky.feed.post.Main
      const fullRecord = {
        ...postRecord,
        createdAt: postRecord.createdAt || toDatetimeString(new Date()),
      }
      await request(
        c,
        `/rest/v1/chapchap_posts?id=eq.${encodeURIComponent(rkey)}&author_id=eq.${encodeURIComponent(profile.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            body: fullRecord.text || '',
            text: fullRecord.text || '',
            record: fullRecord,
          }),
        },
        accessToken,
      )
      return {
        uri: `at://${didForUser(profile.id)}/app.bsky.feed.post/${rkey}`,
        cid: await cidFor(fullRecord),
      }
    },

    /**
     * Apply a batch of repo writes in order, one record at a time.
     *
     * This is deliberately NOT atomic: `chapchap_*` tables have no transaction
     * across them, so if write N fails, writes 1..N-1 stay applied. Callers
     * validate collections up front (see `isSupportedCollection`) so the usual
     * failure mode - a request the engine cannot serve at all - is refused
     * before anything is written.
     */
    async applyWrites(
      {repo, writes}: {repo?: string; writes: ApplyWrite[]},
      accessToken: string,
    ) {
      if (repo) {
        const profile = await profileForUser(c, accessToken)
        if (
          repo !== didForUser(profile.id) &&
          repo !== profile.handle &&
          repo !== 'self'
        ) {
          throw new Error('Cannot write to another repository')
        }
      }
      const results: ApplyWriteResult[] = []
      for (const write of writes) {
        const kind = writeKind(write)
        if (kind === 'create') {
          const {uri, cid} = await engine.createRecord(
            {
              collection: write.collection as ChapchapCollection,
              rkey: write.rkey,
              record: write.value,
            },
            accessToken,
          )
          results.push({
            $type: 'com.atproto.repo.applyWrites#createResult',
            uri,
            cid,
            validationStatus: 'valid',
          })
        } else if (kind === 'update') {
          if (!write.rkey) throw new Error('Update write requires an rkey')
          const {uri, cid} = await engine.putRecord(
            {
              collection: write.collection as typeof COLLECTIONS.post,
              rkey: write.rkey,
              record: write.value,
            },
            accessToken,
          )
          results.push({
            $type: 'com.atproto.repo.applyWrites#updateResult',
            uri,
            cid,
            validationStatus: 'valid',
          })
        } else if (kind === 'delete') {
          if (!write.rkey) throw new Error('Delete write requires an rkey')
          await engine.deleteRecord(
            {
              collection: write.collection as ChapchapCollection,
              rkey: write.rkey,
            },
            accessToken,
          )
          results.push({$type: 'com.atproto.repo.applyWrites#deleteResult'})
        } else {
          throw new Error(`Unsupported write: ${write.$type}`)
        }
      }
      return {results}
    },

    /** Upload a blob and return a lexicon blob reference. */
    async uploadBlob(
      accessToken: string,
      {body, type}: {body: ArrayBuffer; type: string},
    ) {
      const bytes = new Uint8Array(body)
      const maxBytes = 5 * 1024 * 1024
      if (bytes.length > maxBytes) {
        throw new Error('Blob exceeds the 5 MiB upload limit')
      }
      const profile = await profileForUser(c, accessToken)
      // multiformats, not crypto.subtle: Hermes has no subtle digest.
      const digest = await sha256Hasher().digest(bytes)
      const hashHex = Array.from(digest.digest)
        .map(b => b.toString(16).padStart(2, '0'))
        .join('')
      const ext = (type.split('/')[1] ?? 'bin').replace(/[^A-Za-z0-9+_-]/g, '')
      const path = `${profile.id}/${hashHex}.${ext}`
      /*
       * Chunked, not `btoa(String.fromCharCode(...bytes))`: spreading a
       * multi-megabyte array into arguments throws "Maximum call stack size
       * exceeded" (and plain crashes on Hermes), which surfaced as a failed
       * upload for any photo big enough to matter.
       */
      /*
       * `bytes` is a `bytea` column, and PostgREST accepts bytea as *hex*
       * (`\x616263`). Sending base64 text instead does not fail cleanly: Postgres
       * parses a bare string as text and hex-encodes it, so the column ends up
       * holding the ASCII of the base64 (8 bytes for a 3-byte image). Migration
       * 008's `octet_length(bytes) = size` check then rejects every upload, and
       * because that check lives in a row-level-security policy the client saw
       * a generic failure rather than a wrong-length one.
       */
      const hex = bytesToByteaHex(bytes)
      await request(
        c,
        '/rest/v1/chapchap_blobs?on_conflict=path',
        {
          method: 'POST',
          /*
           * `ignore-duplicates`, not `merge-duplicates`: 008 grants INSERT and
           * SELECT on this table and no UPDATE, so `ON CONFLICT DO UPDATE`
           * would be refused 42501. `DO NOTHING` needs only INSERT, and the same
           * photo twice is a no-op instead of a 23505.
           */
          headers: {Prefer: 'resolution=ignore-duplicates'},
          body: JSON.stringify([
            {
              owner_id: profile.id,
              content_type: type,
              size: bytes.length,
              path,
              bytes: hex,
            },
          ]),
        },
        accessToken,
      )
      return {
        // `com.atproto.repo.uploadBlob` returns `{blob}`; returning the BlobRef
        // itself left every caller's `res.blob` undefined, which is what broke
        // image posts and avatar uploads.
        data: {
          blob: {
            $type: 'blob' as const,
            /*
             * A real CIDv1 (raw codec over the sha256 digest), not a made-up
             * string: the profile lexicon validates the record before writing it,
             * and `urn:sha256:...` is not a valid link.
             */
            ref: {
              $link: blobCid(digest),
            } as unknown as app.bsky.embed.images.Image['image'],
            mimeType: type,
            size: bytes.length,
          },
        },
      }
    },
  }
  return engine
}
