import {sha256} from 'js-sha256'
import {CID} from 'multiformats/cid'
import {create as createMultihashDigest} from 'multiformats/hashes/digest'
import * as Hasher from 'multiformats/hashes/hasher'

import {type app, type com} from '#/lexicons'
import {
  type AtUriString,
  type DatetimeString,
  type DidString,
  type HandleString,
  toDatetimeString,
} from '@atproto/syntax'

import {
  defaultSavedFeeds,
  getFeedGenerators as engineGetFeedGenerators,
  feedUri,
  NETWORK_DID,
} from './feeds'
import {didForUser} from './auth'
import {GUEST_HANDLE, GUEST_READ_ONLY_MESSAGE} from './guest'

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

type LikeRow = {post_id: string; created_at: string}
type RepostRow = {post_id: string; created_at: string}

export const COLLECTIONS = {
  post: 'app.bsky.feed.post',
  like: 'app.bsky.feed.like',
  repost: 'app.bsky.feed.repost',
  follow: 'app.bsky.graph.follow',
  /** The owner's own profile record: display name, bio and avatar. */
  profile: 'app.bsky.actor.profile',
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

function cfg(url: string, anonKey: string, fetch?: typeof globalThis.fetch) {
  return {
    origin: new URL(url).origin,
    anonKey,
    fetch: fetch ?? globalThis.fetch,
  }
}

async function request<T>(
  c: ReturnType<typeof cfg>,
  path: string,
  init: RequestInit = {},
  accessToken?: string,
): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('apikey', c.anonKey)
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`)
  else headers.set('Authorization', `Bearer ${c.anonKey}`)
  if (init.body && !headers.has('Content-Type'))
    headers.set('Content-Type', 'application/json')
  const res = await c.fetch(`${c.origin}${path}`, {...init, headers})
  if (!res.ok) {
    let message = `Supabase request failed (${res.status})`
    try {
      const body = await res.json()
      message = body?.msg || body?.error?.message || body?.message || message
    } catch {
      // ignore non-JSON error bodies
    }
    throw new Error(message)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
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
): Promise<PostViewContext> {
  const likesByPost = new Map<string, string>()
  const repostsByPost = new Map<string, string>()
  if (!viewer.profile) return {viewerDid, likesByPost, repostsByPost}
  const [likes, reposts] = await Promise.all([
    request<LikeRow[]>(
      c,
      `/rest/v1/chapchap_post_likes?select=post_id&actor_id=eq.${encodeURIComponent(viewer.profile.id)}`,
      {},
      accessToken,
    ),
    request<RepostRow[]>(
      c,
      `/rest/v1/chapchap_post_reposts?select=post_id&actor_id=eq.${encodeURIComponent(viewer.profile.id)}`,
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
    reasonSubject,
  }: {
    recipientId: string
    actorId: string
    postId: string | null
    kind: string
    reasonSubject: string | null
  },
) {
  if (recipientId === actorId) return // no self-notifications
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
          reason_subject: reasonSubject,
          created_at: toDatetimeString(new Date()),
        },
      ]),
    },
    accessToken,
  )
}

function profileViewBasic(
  row: ProfileRow,
  did: string,
  avatar?: app.bsky.actor.defs.ProfileViewBasic['avatar'],
): app.bsky.actor.defs.ProfileViewBasic {
  return {
    $type: 'app.bsky.actor.defs#profileViewBasic' as const,
    did: did as DidString,
    handle: row.handle as HandleString,
    displayName: row.display_name || undefined,
    avatar,
  }
}

/** Human-readable label for a profile role badge. */
function roleLabel(role: string): string | undefined {
  switch (role) {
    case 'teacher':
      return 'Teacher'
    case 'prefect':
      return 'Prefect'
    case 'admin':
      return 'S.6'
    default:
      return undefined
  }
}

/** Labels that render school + role badges on a profile view. */
function profileLabels(
  row: ProfileRow,
  schoolName: string,
): com.atproto.label.defs.Label[] {
  const now = toDatetimeString(new Date())
  const labels: com.atproto.label.defs.Label[] = [
    {
      $type: 'com.atproto.label.defs#label' as const,
      src: NETWORK_DID,
      uri: `at://${didForUser(row.id)}/app.bsky.actor.profile/${row.handle}`,
      cts: now,
      val: schoolName,
    },
  ]
  const role = roleLabel(row.role)
  if (role) {
    labels.push({
      $type: 'com.atproto.label.defs#label' as const,
      src: NETWORK_DID,
      uri: `at://${didForUser(row.id)}/app.bsky.actor.profile/${row.handle}`,
      cts: now,
      val: role,
    })
  }
  return labels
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
  schoolName: string,
  viewerDid: string | null,
  following: boolean | null,
  followedBy: boolean | null,
  avatar?: app.bsky.actor.defs.ProfileView['avatar'],
): app.bsky.actor.defs.ProfileView {
  return {
    $type: 'app.bsky.actor.defs#profileView' as const,
    did: did as DidString,
    handle: row.handle as HandleString,
    displayName: row.display_name || undefined,
    description: row.description?.trim() ? row.description : undefined,
    avatar,
    labels: profileLabels(row, schoolName),
    verification: verificationStateFor(row),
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

/** The actor profile record, as the client stores and reads it. */
type ActorProfileRecord = {
  $type?: string
  displayName?: string
  description?: string
  avatar?: unknown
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
  return record
}

/**
 * Write the profile columns a profile record owns. Only the three columns
 * migration 013 grants to `authenticated` are touched, so a profile write can
 * never change a role, a school or a verification badge.
 */
async function writeProfileRow(
  c: ReturnType<typeof cfg>,
  accessToken: string,
  profile: {id: string},
  record: unknown,
): Promise<void> {
  const next = (record ?? {}) as ActorProfileRecord
  const patch: Record<string, unknown> = {}

  if ('displayName' in next) {
    const displayName = (next.displayName ?? '').trim()
    if (displayName.length > MAX_DISPLAY_NAME) {
      throw new Error(
        `Display name is too long (${MAX_DISPLAY_NAME} characters max)`,
      )
    }
    patch.display_name = displayName
  }
  if ('description' in next) {
    const description = next.description ?? ''
    if (description.length > MAX_DESCRIPTION) {
      throw new Error(`Bio is too long (${MAX_DESCRIPTION} characters max)`)
    }
    patch.description = description
  }
  if ('avatar' in next) {
    const digest = next.avatar ? blobRefDigest(next.avatar) : null
    if (next.avatar && !digest) throw new Error('Invalid avatar')
    if (digest) {
      const path = await findBlobPath(c, accessToken, profile.id, digest)
      // Claiming someone else's upload, or one that never landed, is a client
      // error - not something to store and show as a broken avatar.
      if (!path) throw new Error('Avatar upload not found')
      patch.avatar_path = path
    } else {
      patch.avatar_path = null
    }
  }

  if (!Object.keys(patch).length) return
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

/**
 * Fetch every profile (and school names) the viewer can read.
 *
 * Enrolled accounts are scoped by their own school's network. Guests have no
 * school to look up, so they read the whole catalog and let the migration-009
 * policies narrow the profiles to their grant's network - the client never
 * decides which network a guest may see.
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
  const allSchools = await request<{id: string; name: string}[]>(
    c,
    '/rest/v1/chapchap_schools?select=id%2Cname',
    {},
    accessToken,
  )
  const schools = Object.fromEntries(
    (allSchools || []).map(s => [s.id, s.name]),
  )
  const rows = await request<ProfileRow[]>(
    c,
    '/rest/v1/chapchap_profiles?select=*',
    {},
    accessToken,
  )
  return {
    rows: (rows || []).sort((a, b) => a.handle.localeCompare(b.handle)),
    schools,
    viewer,
  }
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
  const s = subject as Record<string, unknown>
  const ref = s.__atproto_ref__
  if (ref && typeof ref === 'object' && 'cid' in ref)
    return (ref as {cid: string}).cid
  if (typeof s.cid === 'string') return s.cid
  return null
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
  return {
    $type: 'app.bsky.feed.defs#postView' as const,
    uri: uri as AtUriString,
    cid: await cidFor(record),
    author: profileViewBasic(author, authorDid, avatarByAuthor.get(author.id)),
    record,
    embed,
    viewer,
    indexedAt: row.created_at as DatetimeString,
    likeCount: row.like_count,
    repostCount: row.repost_count,
    replyCount: row.reply_count,
  }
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

export function createChapchapData(
  url: string,
  anonKey: string,
  fetch?: typeof globalThis.fetch,
) {
  const c = cfg(url, anonKey, fetch)

  const engine = {
    c,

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
          body: JSON.stringify(upserts),
        },
        accessToken,
      )
      return {}
    },

    /** Get a detailed profile view of an actor (handle or did). */
    async getProfile({actor}: {actor: string}, accessToken: string) {
      const {rows, schools, viewer} = await networkProfiles(c, accessToken)
      const viewerDid = didForUser(viewer.userId)
      const row = resolveActor(actor, rows)
      if (!row) throw new Error('NotFound')
      const did = didForUser(row.id)
      // Guests follow nobody, so the relationship lookups are skipped rather
      // than run against a profile id they do not have.
      const following = viewer.profile
        ? await isFollowing(c, viewer.profile.id, row.id, accessToken)
        : false
      const followedBy = viewer.profile
        ? await isFollowing(c, row.id, viewer.profile.id, accessToken)
        : false
      const avatars = await avatarsFor(c, accessToken, [row])
      return profileViewFor(
        row,
        did,
        schools[row.school_id] ?? '',
        viewerDid,
        following,
        followedBy,
        avatars.get(row.id),
      )
    },

    /** Get profile views for a list of actors. */
    async getProfiles({actors}: {actors: string[]}, accessToken: string) {
      const {rows, schools, viewer} = await networkProfiles(c, accessToken)
      const viewerDid = didForUser(viewer.userId)
      const matched = actors
        .map(actor => resolveActor(actor, rows))
        .filter((row): row is ProfileRow => Boolean(row))
      const avatars = await avatarsFor(c, accessToken, matched)
      const views: app.bsky.actor.defs.ProfileView[] = matched.map(row =>
        profileViewFor(
          row,
          didForUser(row.id),
          schools[row.school_id] ?? '',
          viewerDid,
          null,
          null,
          avatars.get(row.id),
        ),
      )
      return {profiles: views}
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

    /** Typeahead search over network profiles by handle or display name. */
    async searchActorsTypeahead(
      {term, limit = 10}: {term: string; limit?: number},
      accessToken: string,
    ) {
      const {rows, schools} = await networkProfiles(c, accessToken)
      const q = term.toLowerCase()
      const matches = rows
        .filter(
          r =>
            r.handle.toLowerCase().includes(q) ||
            (r.display_name || '').toLowerCase().includes(q),
        )
        .slice(0, limit)
      return {
        actors: matches.map(r => ({
          $type: 'app.bsky.actor.defs#profileViewBasic' as const,
          did: didForUser(r.id),
          handle: r.handle,
          displayName: r.display_name || undefined,
          labels: profileLabels(r, schools[r.school_id] ?? ''),
          verification: verificationStateFor(r),
        })),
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
      const {rows, schools, viewer} = await networkProfiles(c, accessToken)
      const query = (q ?? term ?? '').trim().toLowerCase()
      const mySchool = viewer.profile?.school_id
      const candidates = mySchool
        ? rows.filter(row => row.school_id === mySchool)
        : rows
      const matched = (
        query
          ? candidates.filter(
              row =>
                row.handle.toLowerCase().includes(query) ||
                (row.display_name || '').toLowerCase().includes(query),
            )
          : candidates
      ).slice(0, limit)
      const avatars = await avatarsFor(c, accessToken, matched)
      // The Explore screen uses `viewer.following` to decide who to suggest, so
      // it has to be the caller's real follow state, not a placeholder.
      const followed = await followedAmong(
        c,
        viewer.profile?.id ?? null,
        matched.map(row => row.id),
        accessToken,
      )
      const empty = new Set<string>()
      return {
        actors: matched.map(row =>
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

    /** List notifications for the requesting account. */
    async listNotifications(
      {
        limit = 50,
        cursor,
        seenAt,
      }: {limit?: number; cursor?: string; seenAt?: string},
      accessToken: string,
    ) {
      const {schools, viewer} = await networkProfiles(c, accessToken)
      // Notifications are addressed to a profile; a guest has none to address.
      if (!viewer.profile) return {cursor: undefined, notifications: []}
      const profile = viewer.profile
      let query = `/rest/v1/chapchap_notifications?select=*&recipient_id=eq.${encodeURIComponent(profile.id)}&order=created_at.desc&limit=${limit}`
      if (cursor) query += `&created_at=lt.${encodeURIComponent(cursor)}`
      if (seenAt) query += `&created_at=lte.${encodeURIComponent(seenAt)}`
      const rows = await request<
        {
          id: string
          actor_id: string
          post_id: string | null
          kind: string
          reason_subject: string | null
          created_at: string
          read_at: string | null
        }[]
      >(c, query, {}, accessToken)
      const actorIds = new Set(
        (rows || []).map(r => r.actor_id).filter(Boolean),
      )
      const actors = await request<ProfileRow[]>(
        c,
        `/rest/v1/chapchap_profiles?select=*&id=in.(${Array.from(actorIds).map(encodeURIComponent).join(',')})`,
        {},
        accessToken,
      )
      const byActor = new Map((actors || []).map(a => [a.id, a]))
      const notifications: app.bsky.notification.listNotifications.Notification[] =
        []
      for (const row of rows || []) {
        const actor = byActor.get(row.actor_id)
        const actorDid = actor ? didForUser(actor.id) : undefined
        notifications.push({
          $type:
            'app.bsky.notification.listNotifications#notification' as const,
          cid: `urn:sha256:${row.id}`,
          uri: `at://${actorDid ?? 'did:plc:unknown'}/app.bsky.feed.post/${row.id}`,
          author: actor
            ? {
                $type: 'app.bsky.actor.defs#profileView' as const,
                did: actorDid!,
                handle: actor.handle,
                displayName: actor.display_name || undefined,
                labels: profileLabels(actor, schools[actor.school_id] ?? ''),
                verification: verificationStateFor(actor),
                createdAt: actor.created_at,
                indexedAt: actor.created_at,
              }
            : (undefined as any),
          isRead: Boolean(row.read_at),
          reason: row.kind as any,
          record: {},
          indexedAt: row.created_at as DatetimeString,
        })
      }
      const nextCursor =
        rows.length === limit
          ? (rows[rows.length - 1]?.created_at ?? undefined)
          : undefined
      return {cursor: nextCursor, notifications}
    },

    /** Count unread notifications for the requesting account. */
    async getUnreadCount({seenAt}: {seenAt?: string}, accessToken: string) {
      const viewer = await viewerFor(c, accessToken)
      if (!viewer.profile) return {count: 0}
      const profile = viewer.profile
      let query = `/rest/v1/chapchap_notifications?select=count&recipient_id=eq.${encodeURIComponent(profile.id)}&read_at=is.null`
      if (seenAt) query += `&created_at=gt.${encodeURIComponent(seenAt)}`
      const rows = await request<{count: string}[]>(c, query, {}, accessToken)
      return {count: Number(rows?.[0]?.count ?? 0)}
    },

    /** Mark the requesting account's notifications as seen. */
    async updateSeen({seenAt}: {seenAt: string}, accessToken: string) {
      const viewer = await viewerFor(c, accessToken)
      // Never a write for a guest: they have no notifications, and the database
      // would reject the update anyway.
      if (!viewer.profile) return {}
      const profile = viewer.profile
      await request(
        c,
        '/rest/v1/chapchap_notifications?read_at=is.null&recipient_id=eq.' +
          encodeURIComponent(profile.id),
        {method: 'PATCH', body: JSON.stringify({read_at: seenAt})},
        accessToken,
      )
      return {}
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
      const authors = await request<ProfileRow[]>(
        c,
        `/rest/v1/chapchap_profiles?select=*&id=in.(${Array.from(authorIds).map(encodeURIComponent).join(',')})`,
        {},
        accessToken,
      )
      const byAuthor = new Map((authors || []).map(a => [a.id, a]))
      const ctx = await viewerReactions(c, viewer, accessToken, viewerDid)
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
      /*
       * Both audiences end up with the ids of the profiles they can read: an
       * enrolled account from its school's network, a guest from whatever the
       * migration-009 policies return. The in-list is only a convenience there;
       * the database is what decides the network.
       */
      let authorIds: string[]
      if (viewer.profile) {
        const school = await request<{network_id: string}[]>(
          c,
          `/rest/v1/chapchap_schools?select=network_id&id=eq.${encodeURIComponent(viewer.profile.school_id)}&limit=1`,
          {},
          accessToken,
        )
        const networkId = school?.[0]?.network_id
        if (!networkId)
          return {
            feed: [] as app.bsky.feed.defs.FeedViewPost[],
            cursor: undefined,
          }
        const networkSchools = await request<{id: string}[]>(
          c,
          `/rest/v1/chapchap_schools?select=id&network_id=eq.${encodeURIComponent(networkId)}`,
          {},
          accessToken,
        )
        const schoolIds = (networkSchools || []).map(s => s.id)
        const members = await request<{id: string}[]>(
          c,
          `/rest/v1/chapchap_profiles?select=id&school_id=in.(${schoolIds.map(encodeURIComponent).join(',')})`,
          {},
          accessToken,
        )
        authorIds = (members || []).map(p => p.id)
      } else {
        const visible = await request<{id: string}[]>(
          c,
          '/rest/v1/chapchap_profiles?select=id',
          {},
          accessToken,
        )
        authorIds = (visible || []).map(p => p.id)
      }
      // An expired or missing guest grant leaves nothing visible; skip the
      // empty `in.()` filter, which PostgREST would reject.
      if (!authorIds.length)
        return {
          feed: [] as app.bsky.feed.defs.FeedViewPost[],
          cursor: undefined,
        }
      let query = `/rest/v1/chapchap_posts?select=*&author_id=in.(${authorIds.map(encodeURIComponent).join(',')})&order=created_at.desc&limit=${limit}`
      if (since) query += `&created_at=gt.${encodeURIComponent(since)}`
      else if (cursor) query += `&created_at=lt.${encodeURIComponent(cursor)}`
      const rows = await request<PostRow[]>(c, query, {}, accessToken)
      const nextCursor =
        rows.length === limit
          ? (rows[rows.length - 1]?.created_at ?? undefined)
          : undefined
      const byId = new Map((rows || []).map(r => [r.id, r]))
      const authorIds2 = new Set((rows || []).map(r => r.author_id))
      const authors = await request<ProfileRow[]>(
        c,
        `/rest/v1/chapchap_profiles?select=*&id=in.(${Array.from(authorIds2).map(encodeURIComponent).join(',')})`,
        {},
        accessToken,
      )
      const byAuthor = new Map((authors || []).map(a => [a.id, a]))
      const ctx = await viewerReactions(c, viewer, accessToken, viewerDid)
      const feed: app.bsky.feed.defs.FeedViewPost[] = []
      for (const row of rows || []) {
        const author = byAuthor.get(row.author_id)
        if (!author) continue
        feed.push({post: await postView(c, row, author, ctx, accessToken)})
      }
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
            ? 'study-tips'
            : undefined
      let query = `/rest/v1/chapchap_posts?select=*&order=created_at.desc&limit=${limit}`
      if (isCampus)
        query += `&author_id=eq.${encodeURIComponent(viewer.userId)}`
      else if (!isNetwork && topic)
        query += `&feed_topic=eq.${encodeURIComponent(topic)}`
      if (cursor) query += `&created_at=lt.${encodeURIComponent(cursor)}`
      const rows = await request<PostRow[]>(c, query, {}, accessToken)
      const nextCursor =
        rows.length === limit
          ? (rows[rows.length - 1]?.created_at ?? undefined)
          : undefined
      const byId = new Map((rows || []).map(r => [r.id, r]))
      const authorIds = new Set((rows || []).map(r => r.author_id))
      const authors = await request<ProfileRow[]>(
        c,
        `/rest/v1/chapchap_profiles?select=*&id=in.(${Array.from(authorIds).map(encodeURIComponent).join(',')})`,
        {},
        accessToken,
      )
      const byAuthor = new Map((authors || []).map(a => [a.id, a]))
      const ctx = await viewerReactions(c, viewer, accessToken, viewerDid)
      const feedPosts: app.bsky.feed.defs.FeedViewPost[] = []
      for (const row of rows || []) {
        const author = byAuthor.get(row.author_id)
        if (!author) continue
        feedPosts.push({post: await postView(c, row, author, ctx, accessToken)})
      }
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
      const viewer = await viewerFor(c, accessToken)
      const viewerDid = didForUser(viewer.userId)
      // A guest has no posts of its own, so its author feed is simply empty
      // rather than an "actor not found" error.
      if (viewer.isGuest && (actor === GUEST_HANDLE || actor === viewerDid))
        return {feed: [], cursor: undefined}
      const rows = await request<ProfileRow[]>(
        c,
        `/rest/v1/chapchap_profiles?select=*&handle=eq.${encodeURIComponent(actor)}&limit=1`,
        {},
        accessToken,
      )
      if (!rows?.[0]) throw new Error('Actor not found')
      const target = rows[0]
      const targetDid = didForUser(target.id)
      let query = `/rest/v1/chapchap_posts?select=*&author_id=eq.${encodeURIComponent(target.id)}&order=created_at.desc&limit=${limit}`
      if (filter === 'posts_no_replies')
        query += `&reply_to_id=is.null&root_id=is.null`
      else if (filter === 'posts_and_replies_only')
        query += `&reply_to_id=not.is.null`
      if (cursor) query += `&created_at=lt.${encodeURIComponent(cursor)}`
      const posts = await request<PostRow[]>(c, query, {}, accessToken)
      const ctx = await viewerReactions(c, viewer, accessToken, viewerDid)
      const feed: app.bsky.feed.defs.FeedViewPost[] = []
      for (const row of posts || []) {
        feed.push({post: await postView(c, row, target, ctx, accessToken)})
      }
      return {
        feed,
        cursor:
          posts.length === limit
            ? (posts[posts.length - 1]?.created_at ?? undefined)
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

    /** Create a record (post, like, repost, follow). Returns {uri, cid}. */
    async createRecord(
      {
        collection,
        record,
        rkey,
      }: {
        collection: (typeof COLLECTIONS)[keyof typeof COLLECTIONS]
        record: unknown
        rkey?: string
      },
      accessToken: string,
    ) {
      const profile = await profileForUser(c, accessToken)
      const authorDid = didForUser(profile.id)
      const id = rkey ?? crypto.randomUUID()
      const now = toDatetimeString(new Date())

      if (collection === COLLECTIONS.post) {
        const postRecord = record as app.bsky.feed.post.Main
        const fullRecord = {
          ...postRecord,
          createdAt: postRecord.createdAt || now,
        }
        const {rootId, parentId} = replyIds(fullRecord.reply)

        // Look the parent up before inserting, so a reply to a missing post
        // fails cleanly instead of leaving an orphan row behind.
        let parentAuthorId: string | null = null
        if (parentId) {
          const parent = await request<{author_id: string}[]>(
            c,
            `/rest/v1/chapchap_posts?select=author_id&id=eq.${encodeURIComponent(parentId)}&limit=1`,
            {},
            accessToken,
          )
          if (!parent?.[0]) {
            // Mapped to a 4xx by the session's fetch handler.
            throw new Error('Reply parent post not found')
          }
          parentAuthorId = parent[0].author_id
        }

        await request(
          c,
          `/rest/v1/chapchap_posts?on_conflict=id`,
          {
            method: 'POST',
            body: JSON.stringify([
              {
                id,
                author_id: profile.id,
                body: fullRecord.text || '',
                text: fullRecord.text || '',
                record: fullRecord,
                feed_topic: 'general',
                root_id: rootId,
                reply_to_id: parentId,
                // Counters are owned by the triggers in migration 013; writing
                // them from here was both denied by the column grants and wrong
                // under concurrency.
                created_at: fullRecord.createdAt,
              },
            ]),
          },
          accessToken,
        )
        // Notify the parent post's author of a reply.
        if (parentId && parentAuthorId) {
          await notify(c, accessToken, {
            recipientId: parentAuthorId,
            actorId: profile.id,
            postId: id,
            kind: 'reply',
            reasonSubject: `at://${authorDid}/app.bsky.feed.post/${id}`,
          })
        }
        const uri = `at://${authorDid}/app.bsky.feed.post/${id}`
        return {uri, cid: await cidFor(fullRecord)}
      }

      if (collection === COLLECTIONS.like) {
        const like = record as {subject: unknown; createdAt: string}
        const postId = subjectRefId(like.subject)
        if (!postId) throw new Error('Invalid like subject')
        await request(
          c,
          `/rest/v1/chapchap_post_likes?on_conflict=actor_id,post_id`,
          {
            method: 'POST',
            body: JSON.stringify([
              {
                actor_id: profile.id,
                post_id: postId,
                created_at: like.createdAt || now,
              },
            ]),
          },
          accessToken,
        )
        const likePost = await request<{author_id: string}[]>(
          c,
          `/rest/v1/chapchap_posts?select=author_id&id=eq.${encodeURIComponent(postId)}&limit=1`,
          {},
          accessToken,
        )
        await notify(c, accessToken, {
          recipientId: likePost?.[0]?.author_id ?? '',
          actorId: profile.id,
          postId,
          kind: 'like',
          reasonSubject: `at://${authorDid}/app.bsky.feed.like/${id}`,
        })
        const uri = `at://${authorDid}/app.bsky.feed.like/${id}`
        return {uri, cid: await cidFor(like)}
      }

      if (collection === COLLECTIONS.repost) {
        const repost = record as {subject: unknown; createdAt: string}
        const postId = subjectRefId(repost.subject)
        if (!postId) throw new Error('Invalid repost subject')
        await request(
          c,
          `/rest/v1/chapchap_post_reposts?on_conflict=actor_id,post_id`,
          {
            method: 'POST',
            body: JSON.stringify([
              {
                actor_id: profile.id,
                post_id: postId,
                created_at: repost.createdAt || now,
              },
            ]),
          },
          accessToken,
        )
        const repostPost = await request<{author_id: string}[]>(
          c,
          `/rest/v1/chapchap_posts?select=author_id&id=eq.${encodeURIComponent(postId)}&limit=1`,
          {},
          accessToken,
        )
        await notify(c, accessToken, {
          recipientId: repostPost?.[0]?.author_id ?? '',
          actorId: profile.id,
          postId,
          kind: 'repost',
          reasonSubject: `at://${authorDid}/app.bsky.feed.repost/${id}`,
        })
        const uri = `at://${authorDid}/app.bsky.feed.repost/${id}`
        return {uri, cid: await cidFor(repost)}
      }

      if (collection === COLLECTIONS.follow) {
        const follow = record as {subject: string; createdAt: string}
        await request(
          c,
          `/rest/v1/chapchap_follows?on_conflict=follower_id,followed_id`,
          {
            method: 'POST',
            body: JSON.stringify([
              {
                follower_id: profile.id,
                followed_id: follow.subject,
                created_at: follow.createdAt || now,
              },
            ]),
          },
          accessToken,
        )
        await notify(c, accessToken, {
          recipientId: follow.subject,
          actorId: profile.id,
          postId: null,
          kind: 'follow',
          reasonSubject: `at://${authorDid}/app.bsky.graph.follow/${id}`,
        })
        const uri = `at://${authorDid}/app.bsky.graph.follow/${id}`
        return {uri, cid: await cidFor(follow)}
      }

      if (collection === COLLECTIONS.profile) {
        await writeProfileRow(c, accessToken, profile, record)
        const uri = `at://${authorDid}/app.bsky.actor.profile/self`
        return {uri, cid: await cidFor(record)}
      }

      throw new Error(`Unsupported collection: ${collection}`)
    },

    /**
     * Read a record. Only the owner's profile record is stored as a record
     * here; posts are rows in `chapchap_posts` and are read through the feed
     * endpoints. Anything else answers NotFound, which is what the client's
     * `getRecord(...).catch(() => undefined)` expects for a fresh account.
     */
    async getRecord(
      {collection, rkey}: {repo?: string; collection: string; rkey: string},
      accessToken: string,
    ) {
      if (collection !== COLLECTIONS.profile) throw new Error('NotFound')
      const rows = await request<ProfileRow[]>(
        c,
        `/rest/v1/chapchap_profiles?select=*&id=eq.${encodeURIComponent(
          (await profileForUser(c, accessToken)).id,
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
        collection,
        rkey,
      }: {
        collection: (typeof COLLECTIONS)[keyof typeof COLLECTIONS]
        rkey: string
      },
      accessToken: string,
    ) {
      const profile = await profileForUser(c, accessToken)
      let path: string
      if (collection === COLLECTIONS.post) {
        path = `/rest/v1/chapchap_posts?id=eq.${encodeURIComponent(rkey)}&author_id=eq.${encodeURIComponent(profile.id)}`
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
      return {}
    },

    /** Replace a post record, or the owner's profile record. */
    async putRecord(
      {
        repo,
        collection,
        rkey,
        record,
      }: {
        repo?: string
        collection: typeof COLLECTIONS.post | typeof COLLECTIONS.profile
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
    async applyWrites({writes}: {writes: ApplyWrite[]}, accessToken: string) {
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

    /** Upload a blob and return a lexicon blob reference. Bytes are stored base64-encoded. */
    async uploadBlob(
      accessToken: string,
      {body, type}: {body: ArrayBuffer; type: string},
    ) {
      const profile = await profileForUser(c, accessToken)
      const bytes = new Uint8Array(body)
      // multiformats, not crypto.subtle: Hermes has no subtle digest.
      const digest = await sha256Hasher().digest(bytes)
      const hashHex = Array.from(digest.digest)
        .map(b => b.toString(16).padStart(2, '0'))
        .join('')
      const ext = (type.split('/')[1] ?? 'bin').replace(/[^A-Za-z0-9+_-]/g, '')
      const path = `${profile.id}/${hashHex}.${ext}`
      const b64 = btoa(String.fromCharCode(...bytes))
      await request(
        c,
        '/rest/v1/chapchap_blobs',
        {
          method: 'POST',
          body: JSON.stringify([
            {
              owner_id: profile.id,
              content_type: type,
              size: bytes.length,
              path,
              bytes: b64,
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
