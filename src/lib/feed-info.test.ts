import {TIMELINE_SAVED_FEED} from '#/lib/constants'

import {createFollowingFeedSourceInfo} from './feed-info'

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
