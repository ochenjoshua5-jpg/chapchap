import {CHAPCHAP_DEFERRED_FEATURES_OFF} from '#/env'

/**
 * Everything outside the core social loop, in one place.
 *
 * The core loop is: sign up or sign in -> my school's feed -> post text or
 * images -> like, reply, follow -> view and edit my profile -> notifications ->
 * search people in my school -> sign out.
 *
 * Every other surface (DMs, the feed marketplace, starter packs, lists,
 * verification, video, live, the trending widget, bookmarks, drafts, the
 * Atmosphere screen) is unfinished on this backend. Instead of leaving entry
 * points that open a broken or empty screen, they are hidden behind
 * `CHAPCHAP_DEFERRED_FEATURES_OFF` — the same flag the navigation gates and the
 * engine's unimplemented-XRPC warning already use, and on by default.
 *
 * One flag, one module: a surface that is ready is removed from this list, and
 * every button that shows it comes back with it.
 */
export type ChapchapSurface =
  | 'messages'
  | 'feeds'
  | 'lists'
  | 'starterPacks'
  | 'verification'
  | 'video'
  | 'gif'
  | 'live'
  | 'trending'
  | 'bookmarks'
  | 'drafts'
  | 'atmosphere'
  /** Per-post reply settings: the engine only stores "everybody". */
  | 'replySettings'
  /** Following-feed visibility controls this build does not honor. */
  | 'followingFeedPreferences'
  /** Quote-post visibility preferences are unsupported in this build. */
  | 'followingFeedQuotePosts'
  /** Experimental saved-feed merging is unsupported in this build. */
  | 'followingFeedMerge'
  /** Search over posts is not implemented; people search remains available. */
  | 'postSearch'
  /** Account and thread mute actions have no local backend implementation. */
  | 'muteActions'
  /** Pinning, custom pronouns, and profile-link editing are not persisted here. */
  | 'profileExtras'

/** True while the app is limited to the core loop (the default). */
export const CHAPCHAP_CORE_ONLY = CHAPCHAP_DEFERRED_FEATURES_OFF

/** Surfaces that need a backend this build does not have. */
const NOT_READY: ReadonlySet<ChapchapSurface> = new Set<ChapchapSurface>([
  'messages',
  'feeds',
  'lists',
  'starterPacks',
  'verification',
  'video',
  'gif',
  'live',
  'trending',
  'bookmarks',
  'drafts',
  'atmosphere',
  'replySettings',
  'followingFeedPreferences',
  'followingFeedQuotePosts',
  'followingFeedMerge',
  'postSearch',
  'muteActions',
  'profileExtras',
])

/**
 * Whether an entry point for `surface` should be rendered.
 *
 * Call it at the render site (`{isChapchapSurfaceEnabled('drafts') && ...}`),
 * never store the result: the flag is baked in at build time and reading it
 * through the function keeps every call site honest and greppable.
 */
export function isChapchapSurfaceEnabled(surface: ChapchapSurface): boolean {
  return !(CHAPCHAP_CORE_ONLY && NOT_READY.has(surface))
}
