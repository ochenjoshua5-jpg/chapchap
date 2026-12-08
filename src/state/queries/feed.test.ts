import {UnsupportedFeatureError} from '#/lib/errors'
import {hydrateFeedGenerator, hydrateList} from '#/lib/feed-hydration'

describe('feed hydration of unsupported sources', () => {
  it('throws a typed error when a feed generator view is missing', () => {
    expect(() => hydrateFeedGenerator(undefined)).toThrow(
      UnsupportedFeatureError,
    )
    expect(() => hydrateFeedGenerator(null)).toThrow(UnsupportedFeatureError)
    // `app.bsky.feed.getFeedGenerator` currently answers 501, so a caller that
    // unwraps `{}` ends up here with an object that has no `uri`.
    expect(() =>
      hydrateFeedGenerator({} as Parameters<typeof hydrateFeedGenerator>[0]),
    ).toThrow(UnsupportedFeatureError)
  })

  it('throws a typed error when a list view is missing', () => {
    expect(() => hydrateList(undefined)).toThrow(UnsupportedFeatureError)
    expect(() => hydrateList(null)).toThrow(UnsupportedFeatureError)
    expect(() => hydrateList({} as Parameters<typeof hydrateList>[0])).toThrow(
      UnsupportedFeatureError,
    )
  })

  it('names the missing method so the UI can explain the gap', () => {
    try {
      hydrateList(undefined)
      throw new Error('expected hydrateList to throw')
    } catch (err) {
      expect(err).toBeInstanceOf(UnsupportedFeatureError)
      const typed = err as UnsupportedFeatureError
      expect(typed.feature).toBe('list')
      expect(typed.nsid).toBe('app.bsky.graph.getList')
    }
  })
})
