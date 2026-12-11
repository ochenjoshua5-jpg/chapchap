import {AtUri} from '@atproto/syntax'
import {RichText} from '@bsky/sdk/richtext'
import {t} from '@lingui/core/macro'

import {UnsupportedFeatureError} from '#/lib/errors'
import {sanitizeDisplayName} from '#/lib/strings/display-names'
import {sanitizeHandle} from '#/lib/strings/handles'
import {type FeedSourceInfo} from '#/state/queries/feed'
import type {app} from '#/lexicons'
import {router} from '#/routes'

/**
 * Hydration helpers for feed sources (feed generators and lists).
 *
 * They live in their own module rather than in `#/state/queries/feed` so they
 * stay free of the query/session import graph: they are pure, and the guards
 * below are what stops an unimplemented endpoint from turning into
 * `TypeError: Cannot read properties of undefined (reading 'uri')` deeper in
 * the render tree.
 */

export function hydrateFeedGenerator(
  view: app.bsky.feed.defs.GeneratorView | null | undefined,
): FeedSourceInfo {
  if (!view || !view.uri) {
    throw new UnsupportedFeatureError('feed generator', {
      nsid: 'app.bsky.feed.getFeedGenerator',
    })
  }
  const urip = new AtUri(view.uri)
  const collection =
    urip.collection === 'app.bsky.feed.generator' ? 'feed' : 'lists'
  const href = `/profile/${urip.hostname}/${collection}/${urip.rkey}`
  const route = router.matchPath(href)

  const description = new RichText({
    text: view.description || '',
    facets: (view.descriptionFacets || [])?.slice(),
  })

  if (!view.descriptionFacets) {
    description.detectFacetsWithoutResolution()
  }

  return {
    type: 'feed',
    view,
    uri: view.uri,
    feedDescriptor: `feedgen|${view.uri}`,
    cid: view.cid,
    route: {
      href,
      name: route[0],
      params: route[1],
    },
    avatar: view.avatar,
    displayName: view.displayName
      ? sanitizeDisplayName(view.displayName)
      : t`Feed by ${sanitizeHandle(view.creator.handle, '@')}`,
    description,
    creatorDid: view.creator.did,
    creatorHandle: view.creator.handle,
    likeCount: view.likeCount,
    acceptsInteractions: view.acceptsInteractions,
    likeUri: view.viewer?.like,
    contentMode: view.contentMode,
  }
}

export function hydrateList(
  view: app.bsky.graph.defs.ListView | null | undefined,
): FeedSourceInfo {
  if (!view || !view.uri) {
    throw new UnsupportedFeatureError('list', {
      nsid: 'app.bsky.graph.getList',
    })
  }
  const urip = new AtUri(view.uri)
  const collection =
    urip.collection === 'app.bsky.feed.generator' ? 'feed' : 'lists'
  const href = `/profile/${urip.hostname}/${collection}/${urip.rkey}`
  const route = router.matchPath(href)

  const description = new RichText({
    text: view.description || '',
    facets: (view.descriptionFacets || [])?.slice(),
  })

  if (!view.descriptionFacets) {
    description.detectFacetsWithoutResolution()
  }

  return {
    type: 'list',
    view,
    uri: view.uri,
    feedDescriptor: `list|${view.uri}`,
    route: {
      href,
      name: route[0],
      params: route[1],
    },
    cid: view.cid,
    avatar: view.avatar,
    description,
    creatorDid: view.creator.did,
    creatorHandle: view.creator.handle,
    displayName: view.name
      ? sanitizeDisplayName(view.name)
      : t`User List by ${sanitizeHandle(view.creator.handle, '@')}`,
    contentMode: undefined,
  }
}
