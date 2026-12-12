import {RichText} from '@bsky/sdk/richtext'

import {CHAPCHAP_SCHOOL_FEED_URI, TIMELINE_SAVED_FEED} from '#/lib/constants'
import {type app} from '#/lexicons'
import {
  type FeedSourceInfo,
  type SavedFeedSourceInfo,
} from '#/state/queries/feed'

/**
 * Feed info for the Following timeline.
 *
 * Used for the pinned `timeline` item, and - importantly - for signed-out
 * visitors: `usePinnedFeedsInfos` deliberately returns no feeds for them, but
 * Home still renders a Following page, which needs a real info object. Handing
 * it `undefined` crashed the whole app with
 * `TypeError: Cannot read properties of undefined (reading 'uri')`.
 */
const DEFAULT_FOLLOWING_SAVED_FEED: app.bsky.actor.defs.SavedFeed = {
  // Saved feeds normally carry a preference id; this one exists only so the
  // signed-out Following page has a well-formed info object.
  id: 'following',
  ...TIMELINE_SAVED_FEED,
}

export function createFollowingFeedSourceInfo(
  savedFeed: app.bsky.actor.defs.SavedFeed = DEFAULT_FOLLOWING_SAVED_FEED,
): SavedFeedSourceInfo {
  return {
    type: 'feed',
    displayName: 'Following',
    uri: savedFeed.value,
    feedDescriptor: 'following',
    route: {
      href: '/',
      name: 'Home',
      params: {},
    },
    cid: '',
    avatar: '',
    description: new RichText({text: ''}),
    creatorDid: '',
    creatorHandle: '',
    likeCount: 0,
    likeUri: '',
    savedFeed,
    contentMode: undefined,
  }
}

/**
 * Resolve pinned sources in preference order. If the configured Discover
 * generator is missing from the backend, keep Home usable with a chronological
 * Following source instead of dropping the tab entirely.
 */
export function resolvePinnedFeedInfos(
  pinnedItems: app.bsky.actor.defs.SavedFeed[],
  resolved: Map<string, FeedSourceInfo>,
): SavedFeedSourceInfo[] {
  const result: SavedFeedSourceInfo[] = []
  for (const pinnedItem of pinnedItems) {
    const feedInfo = resolved.get(pinnedItem.value)
    if (feedInfo) {
      result.push({...feedInfo, savedFeed: pinnedItem})
    } else if (pinnedItem.type === 'timeline') {
      result.push(createFollowingFeedSourceInfo(pinnedItem))
    }
  }

  const schoolFeedIsUnavailable = pinnedItems.some(
    item =>
      item.type === 'feed' &&
      item.value === CHAPCHAP_SCHOOL_FEED_URI &&
      !resolved.has(item.value),
  )
  const hasFollowing = result.some(item => item.feedDescriptor === 'following')
  if (schoolFeedIsUnavailable && !hasFollowing) {
    result.unshift(createFollowingFeedSourceInfo())
  }

  return result
}
