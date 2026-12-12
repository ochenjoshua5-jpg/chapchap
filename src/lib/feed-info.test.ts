import {CHAPCHAP_SCHOOL_FEED_URI, TIMELINE_SAVED_FEED} from '#/lib/constants'
import {app} from '#/lexicons'
import {type FeedSourceInfo} from '#/state/queries/feed'
import {
  createFollowingFeedSourceInfo,
  resolvePinnedFeedInfos,
} from './feed-info'

describe('createFollowingFeedSourceInfo', () => {
  it('describes the Following timeline without any pinned feeds', () => {
    const info = createFollowingFeedSourceInfo()

    expect(info.type).toBe('feed')
    expect(info.feedDescriptor).toBe('following')
    expect(info.uri).toBe(TIMELINE_SAVED_FEED.value)
    expect(info.savedFeed).toMatchObject({
      type: 'timeline',
      value: TIMELINE_SAVED_FEED.value,
      pinned: true,
    })
    // FeedPage reads these on every render; a missing description used to be a
    // second crash behind the missing-info one.
    expect(info.displayName).toBeTruthy()
    expect(info.description).toBeDefined()
    expect(info.route.name).toBe('Home')
  })

  it('keeps a pinned timeline saved feed when one is given', () => {
    const savedFeed = {
      id: 'custom-id',
      ...TIMELINE_SAVED_FEED,
      pinned: false,
    }
    const info = createFollowingFeedSourceInfo(savedFeed)

    expect(info.savedFeed).toBe(savedFeed)
    expect(info.uri).toBe('following')
  })
})

const discoverFeed = {
  id: 'discover',
  type: 'feed',
  value: CHAPCHAP_SCHOOL_FEED_URI,
  pinned: true,
} satisfies app.bsky.actor.defs.SavedFeed

const followingFeed = {
  id: 'following',
  type: 'timeline',
  value: 'following',
  pinned: true,
} satisfies app.bsky.actor.defs.SavedFeed

describe('resolvePinnedFeedInfos', () => {
  it('uses Following when the configured Discover generator is unavailable', () => {
    const feeds = resolvePinnedFeedInfos([discoverFeed], new Map())

    expect(feeds).toHaveLength(1)
    expect(feeds[0]).toMatchObject({
      displayName: 'Following',
      uri: 'following',
      feedDescriptor: 'following',
    })
  })

  it('does not duplicate an already pinned Following feed', () => {
    const feeds = resolvePinnedFeedInfos(
      [discoverFeed, followingFeed],
      new Map(),
    )

    expect(feeds.map(feed => feed.feedDescriptor)).toEqual(['following'])
    expect(feeds[0].savedFeed).toEqual(followingFeed)
  })

  it('keeps Discover when the backend returns its generator metadata', () => {
    const discoverInfo = {
      type: 'feed',
      uri: CHAPCHAP_SCHOOL_FEED_URI,
      feedDescriptor: `feedgen|${CHAPCHAP_SCHOOL_FEED_URI}`,
    } as unknown as FeedSourceInfo
    const feeds = resolvePinnedFeedInfos(
      [discoverFeed],
      new Map([[CHAPCHAP_SCHOOL_FEED_URI, discoverInfo]]),
    )

    expect(feeds.map(feed => feed.feedDescriptor)).toEqual([
      `feedgen|${CHAPCHAP_SCHOOL_FEED_URI}`,
    ])
  })
})
