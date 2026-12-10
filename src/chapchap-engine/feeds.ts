import {sha256} from 'js-sha256'
import {CID} from 'multiformats/cid'
import * as Hasher from 'multiformats/hashes/hasher'

import {type app} from '#/lexicons'

import {
  CHAPCHAP_FEED_DID,
  CHAPCHAP_FEED_HANDLE,
  CHAPCHAP_FEED_IDS,
  chapchapFeedUri,
} from './feed-identifiers'

const NETWORK_DID = CHAPCHAP_FEED_DID
const OWNER_HANDLE = CHAPCHAP_FEED_HANDLE
export {NETWORK_DID}
export const feedUri = chapchapFeedUri

const CREATED_AT = '2026-01-01T00:00:00.000Z'
const FEEDS = [
  {id: CHAPCHAP_FEED_IDS[0], name: 'All Naalya'},
  {id: CHAPCHAP_FEED_IDS[1], name: 'My Campus'},
  {id: CHAPCHAP_FEED_IDS[2], name: 'Official Notices'},
  {id: CHAPCHAP_FEED_IDS[3], name: 'UNEB Study Vault'},
] as const

const FEEDS_BY_URI = new Map<string, (typeof FEEDS)[number]>(
  FEEDS.map(feed => [feedUri(feed.id), feed]),
)

/** Resolve an internal ChapChap feed URI without accepting unknown identifiers. */
export function getChapChapFeed(uri: string) {
  return FEEDS_BY_URI.get(uri)
}

/** New accounts start with the native Following timeline and four pinned feeds. */
export function defaultSavedFeeds(): app.bsky.actor.defs.SavedFeedsPrefV2 {
  return {
    $type: 'app.bsky.actor.defs#savedFeedsPrefV2',
    items: [
      {id: 'following', type: 'timeline', value: 'following', pinned: true},
      ...FEEDS.map(({id}) => ({
        id,
        type: 'feed' as const,
        value: feedUri(id),
        pinned: true,
      })),
    ],
  }
}

/** Metadata for known feeds, in request order. Unknown URIs are not fabricated. */
export async function getFeedGenerators(
  uris: readonly string[],
): Promise<app.bsky.feed.defs.GeneratorView[]> {
  const {encode} = await import('@ipld/dag-cbor')
  const hasher = Hasher.from({
    name: 'sha2-256',
    code: 0x12,
    encode: input => new Uint8Array(sha256.arrayBuffer(input)),
  })
  const views = await Promise.all(
    FEEDS.map(async feed => {
      // Hash the actual generated feed record, rather than inventing a CID.
      const record = {
        $type: 'app.bsky.feed.generator',
        did: NETWORK_DID,
        displayName: feed.name,
        createdAt: CREATED_AT,
      }
      const digest = await hasher.digest(encode(record))
      return {
        $type: 'app.bsky.feed.defs#generatorView' as const,
        uri: feedUri(feed.id),
        cid: CID.createV1(0x71, digest).toString() as `${string}`,
        did: NETWORK_DID,
        creator: {
          did: NETWORK_DID,
          handle: OWNER_HANDLE,
          displayName: 'ChapChap',
        },
        displayName: feed.name,
        indexedAt: CREATED_AT,
      } satisfies app.bsky.feed.defs.GeneratorView
    }),
  )
  const byUri = new Map(views.map(view => [view.uri as string, view]))
  return uris.flatMap(uri => {
    const feed = byUri.get(uri)
    return feed ? [feed] : []
  })
}
