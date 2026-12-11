jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')

import {CID} from 'multiformats/cid'

import {DISCOVER_FEED_URI} from '#/lib/constants'
import {app} from '#/lexicons'
import {defaultSavedFeeds, getFeedGenerators} from './feeds'

describe('ChapChap feed catalogue', () => {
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

  it('does not register the configured upstream Discover generator', async () => {
    await expect(getFeedGenerators([DISCOVER_FEED_URI])).resolves.toEqual([])
  })
})
