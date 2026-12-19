import {type Insets, Platform} from 'react-native'
import {type Service} from '@atproto/lex'

import {getMissingSupabaseEnv} from '#/lib/supabaseConfig'
import {CHAPCHAP_PROXY_DID, IS_DEV} from '#/env'
import {getAppUrl} from '#/env/common'
import {type app} from '#/lexicons'

export const LOCAL_DEV_SERVICE =
  Platform.OS === 'android' ? 'http://10.0.2.2:2583' : 'http://localhost:2583'
const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL

if (IS_DEV && getMissingSupabaseEnv().length > 0) {
  throw new Error(
    `Missing required ChapChap Supabase configuration: ${getMissingSupabaseEnv().join(', ')}. ` +
      'Copy .env.example to .env.local and set the project URL and client-safe anon/publishable key.',
  )
}
export const CHAPCHAP_SERVICE = supabaseUrl ?? ''

/** Whether a persisted service URL points at the configured Supabase project. */
export function isChapChapServiceUrl(service?: string): boolean {
  if (!service || !CHAPCHAP_SERVICE) return false
  try {
    return new URL(service).origin === new URL(CHAPCHAP_SERVICE).origin
  } catch {
    return false
  }
}

export const SUPPORT_URL = '/support'
export const STATUS_PAGE_URL = `${CHAPCHAP_SERVICE}/`
export const APP_DOWNLOAD_URL = getAppUrl('/download')
export const CHAT_SERVICE = CHAPCHAP_SERVICE
export const EMBED_SERVICE = CHAPCHAP_SERVICE
export const EMBED_SCRIPT = `${EMBED_SERVICE}/static/embed.js`
export const STARTER_PACK_DEFAULT_SIZE = 150
export const STARTER_PACK_MAX_SIZE = 500
export const CARD_ASPECT_RATIO = 1200 / 630

/** In-app support route served by the ChapChap web app. */
export function FEEDBACK_FORM_URL(_account?: {
  email?: string
  handle?: string
}): string {
  return SUPPORT_URL
}

export const MAX_DISPLAY_NAME = 64
export const MAX_DESCRIPTION = 256
export const MAX_PRONOUNS = 20

export const MAX_GRAPHEME_LENGTH = 300

export const MAX_DRAFT_GRAPHEME_LENGTH = 1000

export const MAX_DM_GRAPHEME_LENGTH = 1000

export const MAX_GROUP_NAME_GRAPHEME_LENGTH = 50

// Recommended is 100 per: https://www.w3.org/WAI/GL/WCAG20/tests/test3.html
// but increasing limit per user feedback
export const MAX_ALT_TEXT = 2000

export const MAX_REPORT_REASON_GRAPHEME_LENGTH = 2000

/** Moderation inbox badges display 99+ at or above this unread count. */
export const UNREAD_NOTIFICATION_CAP = 100

/*
 * Guest (anonymous) sessions have a Supabase auth user but no
 * `chapchap_profiles` row. The wording lives in the engine so the auth path and
 * the UI share it; re-exported here for app code that already imports
 * constants.
 */
export {GUEST_HANDLE, GUEST_READ_ONLY_MESSAGE} from '#/chapchap-engine/guest'
export {
  ACCESS_CODE_REJECTED_MESSAGE,
  ACCESS_CODE_REQUIRED_MESSAGE,
  normalizeAccessCode,
} from '#/lib/accessCode'

export function IS_TEST_USER(handle?: string) {
  return handle && handle?.endsWith('.test')
}

export function IS_PROD_SERVICE(url?: string) {
  return url && url.startsWith(CHAPCHAP_SERVICE)
}

export const MAX_IMAGE_UPLOAD_SIZE_BYTES = 1_000_000

export const IMAGE_SIZE_CONFIG_POSTS = {
  maxDimension: 3000,
  maxSize: MAX_IMAGE_UPLOAD_SIZE_BYTES,
}

export const IMAGE_SIZE_CONFIG_AVATAR = {
  maxDimension: 1000,
  maxSize: MAX_IMAGE_UPLOAD_SIZE_BYTES,
}

export const IMAGE_SIZE_CONFIG_BANNER = {
  maxDimension: 3000,
  maxSize: MAX_IMAGE_UPLOAD_SIZE_BYTES,
}

export const IMAGE_SIZE_CONFIG_2K_1MB = {
  maxDimension: 2000,
  maxSize: MAX_IMAGE_UPLOAD_SIZE_BYTES,
}

const LINK_META_PROXY_URL = `${CHAPCHAP_SERVICE}/functions/v1/link-meta?url=`
export function LINK_META_PROXY(_serviceUrl: string) {
  return LINK_META_PROXY_URL
}

/** Serves a page's favicon as a PNG, at most 64px. */
const LINK_FAVICON_PROXY_URL = `${CHAPCHAP_SERVICE}/functions/v1/link-favicon?url=`
export function LINK_FAVICON_PROXY() {
  return LINK_FAVICON_PROXY_URL
}

// Hitslop constants
export const createHitslop = (size: number): Insets => ({
  top: size,
  left: size,
  bottom: size,
  right: size,
})
export const HITSLOP_10 = createHitslop(10)
export const HITSLOP_20 = createHitslop(20)
export const HITSLOP_30 = createHitslop(30)
export const LANG_DROPDOWN_HITSLOP = {top: 10, bottom: 10, left: 4, right: 4}
export const BACK_HITSLOP = HITSLOP_30
export const MAX_POST_LINES = 25

/*
 * Bluesky's own feed generators (`whats-hot`, `thevids`, `with-friends`, ...)
 * used to be referenced here. They are atproto records hosted by Bluesky, so
 * ChapChap could neither fetch nor render them, and they are not part of this
 * network. Discovery is served by `chapchap-engine/feeds.ts` instead
 * (`feedUri('all-naalya')` and friends).
 */

export const TIMELINE_SAVED_FEED = {
  type: 'timeline',
  value: 'following',
  pinned: true,
}

/**
 * ChapChap's school feed ("All Naalya"), the closest equivalent to the
 * "Discover" tab this app used to point at on Bluesky.
 *
 * Spelled out rather than imported from `#/chapchap-engine/feeds` because that
 * module pulls in the dag-cbor/CID hashing used to mint generator CIDs, and
 * this file must stay importable from the app's entry surface. The two values
 * are asserted to match in `chapchap-engine/feeds.test.ts`.
 */
export const CHAPCHAP_SCHOOL_FEED_ID = 'all-naalya'
export const CHAPCHAP_SCHOOL_FEED_URI = `at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/app.bsky.feed.generator/${CHAPCHAP_SCHOOL_FEED_ID}`

// ChapChap has no production Discover feed yet. Recommend only the native
// Following timeline until a ChapChap-owned feed is implemented.
export const RECOMMENDED_SAVED_FEEDS: Pick<
  app.bsky.actor.defs.SavedFeed,
  'type' | 'value' | 'pinned'
>[] = [TIMELINE_SAVED_FEED]

export const GIF_SERVICE = `${CHAPCHAP_SERVICE}/functions/v1/gif`

export const GIF_KLIPY_SEARCH = (params: string) =>
  `${GIF_SERVICE}/klipy/v2/search?${params}`
export const GIF_KLIPY_FEATURED = (params: string) =>
  `${GIF_SERVICE}/klipy/v2/featured?${params}`

export const MAX_LABELERS = 20

/*
 * There are deliberately no `VIDEO_SERVICE`/`VIDEO_SERVICE_DID` constants: this
 * deployment has no video service, and the upload path is gated off in
 * `#/lib/media/video/upload`. Reintroducing them means reintroducing a target
 * no engine method serves.
 */

export const VIDEO_MAX_DURATION_MS = 10 * 60 * 1000 // 10 minutes in milliseconds
/**
 * Maximum size of a video in megabytes, _not_ mebibytes. Backend uses
 * ISO megabytes.
 */
export const VIDEO_MAX_SIZE_MB = 300
export const VIDEO_MAX_SIZE = VIDEO_MAX_SIZE_MB * 1000 * 1000 // 300mb

export const SUPPORTED_MIME_TYPES = [
  'video/mp4',
  'video/mpeg',
  'video/webm',
  'video/quicktime',
  'image/gif',
] as const

export type SupportedMimeTypes = (typeof SUPPORTED_MIME_TYPES)[number]

export const EMOJI_REACTION_LIMIT = 5

// In-app support/legal routes served by the ChapChap web application.
export const urls = {
  website: {
    blog: {
      findFriendsAnnouncement: '/support',
      initialVerificationAnnouncement: '/support',
      searchTipsAndTricks: '/support',
    },
    support: {
      findFriendsPrivacyPolicy: '/support/privacy',
    },
  },
}

export const PUBLIC_APPVIEW = CHAPCHAP_SERVICE
export const PUBLIC_APPVIEW_DID = 'did:web:chapchap.app'
export const PUBLIC_STAGING_APPVIEW_DID = 'did:web:chapchap.app'

/**
 * ChapChap moderation routing target. A lex client's `service` option uses
 * the DID/service-id pair for this request; deployment must expose this service
 * on the configured ChapChap DID.
 */
export const MOD_PROXY_SERVICE: Service = `${CHAPCHAP_PROXY_DID}#chapchap_moderation`

/** ChapChap notification routing target for push registration requests. */
export const NOTIF_SERVICE: Service = `${CHAPCHAP_PROXY_DID}#chapchap_notif`

export const webLinks = {
  tos: '/support/tos',
  privacy: '/support/privacy',
  community: '/support/community-guidelines',
}
