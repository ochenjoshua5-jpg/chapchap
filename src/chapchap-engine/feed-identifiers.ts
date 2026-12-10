/**
 * Stable identifiers for feeds served directly by the ChapChap engine.
 *
 * The authority is ChapChap's own handle, not a third-party generator or a
 * synthetic PLC identity. These URIs are routing keys for the in-process
 * engine; they are never resolved against an external AppView.
 */
export const CHAPCHAP_FEED_HANDLE = 'chapchap.app'
export const CHAPCHAP_FEED_DID = 'did:web:chapchap.app'

export const CHAPCHAP_FEED_IDS = [
  'all-naalya',
  'my-campus',
  'official-notices',
  'uneb-study-vault',
] as const

export type ChapChapFeedId = (typeof CHAPCHAP_FEED_IDS)[number]

/** Return the stable AT URI used as an internal ChapChap feed key. */
export function chapchapFeedUri(
  id: string,
): `at://${string}/app.bsky.feed.generator/${string}` {
  return `at://${CHAPCHAP_FEED_HANDLE}/app.bsky.feed.generator/${id}`
}
