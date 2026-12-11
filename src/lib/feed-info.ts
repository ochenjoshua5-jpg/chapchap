import {RichText} from '@bsky/sdk/richtext'

import {TIMELINE_SAVED_FEED} from '#/lib/constants'
import {type SavedFeedSourceInfo} from '#/state/queries/feed'
import {type app} from '#/lexicons'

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
