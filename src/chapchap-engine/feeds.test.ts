jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')

import {CID} from 'multiformats/cid'

import {
  CHAPCHAP_SCHOOL_FEED_ID,
  CHAPCHAP_SCHOOL_FEED_URI,
} from '#/lib/constants'
import {app} from '#/lexicons'
import {defaultSavedFeeds, feedUri, getFeedGenerators} from './feeds'

describe('ChapChap feed catalogue', () => {
  /*
   * `constants.ts` spells the school-feed URI out instead of importing
   * `feedUri`, so the two can drift. This is the assertion that keeps the
   * spelled-out copy honest.
   */
  it('spells the school feed URI exactly as feedUri() builds it', () => {
    expect(CHAPCHAP_SCHOOL_FEED_URI).toBe(feedUri(CHAPCHAP_SCHOOL_FEED_ID))
  })

  it('provides five pinned native feeds with valid preference shapes', () => {
    const pref = defaultSavedFeeds()
    expect(app.bsky.actor.defs.savedFeedsPrefV2.matches(pref)).toBe(true)
    expect(pref.items).toHaveLength(5)
    expect(pref.items.every(item => item.pinned)).toBe(true)
    expect(pref.items[0]).toMatchObject({type: 'timeline', value: 'following'})
  })

  it('returns lexicon-valid generator metadata in request order', async () => {
    const feeds = defaultSavedFeeds().items.slice(1)
    const views = await getFeedGenerators([
      feeds[2].value,
      'at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/app.bsky.feed.generator/unknown',
      feeds[0].value,
    ])
    expect(views.map(view => view.displayName)).toEqual([
      'Official Notices',
      'All Naalya',
    ])
    for (const view of views) {
      expect(app.bsky.feed.defs.generatorView.matches(view)).toBe(true)
      expect(CID.parse(view.cid).code).toBe(0x71)
    }
  })

  /*
   * The school feed used to be an upstream generator this app merely linked to,
   * so asking for its metadata had to come back empty. It is now the app's own
   * feed, so the same URI resolves to real metadata - and an unregistered URI
   * still yields nothing, which is the empty-but-valid state the feed screens
   * rely on.
   */
  it('resolves the school feed and fabricates nothing for unknown URIs', async () => {
    const [school] = await getFeedGenerators([CHAPCHAP_SCHOOL_FEED_URI])
    expect(school.displayName).toBe('All Naalya')

    await expect(
      getFeedGenerators([feedUri('not-a-real-feed')]),
    ).resolves.toEqual([])
  })
})
