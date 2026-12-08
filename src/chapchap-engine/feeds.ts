import {sha256} from 'js-sha256'
import {CID} from 'multiformats/cid'
import * as Hasher from 'multiformats/hashes/hasher'

import {type app} from '#/lexicons'

// Internal synthetic identity, not a claim of an externally registered DID.
// Only the eventual in-process engine should resolve these feed URIs.
export const NETWORK_DID = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'
const CREATED_AT = '2026-01-01T00:00:00.000Z'
const OWNER_HANDLE = 'network.chapchap.invalid'

const FEEDS = [
  {id: 'all-naalya', name: 'All Naalya'},
  {id: 'my-campus', name: 'My Campus'},
  {id: 'official-notices', name: 'Official Notices'},
  {id: 'uneb-study-vault', name: 'UNEB Study Vault'},
] as const

export const feedUri = (id: string) =>
  `at://${NETWORK_DID}/app.bsky.feed.generator/${id}` as const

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
