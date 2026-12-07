import {type Client} from '@atproto/lex'

import {app} from '#/lexicons'
import {HomeFeedAPI} from './home'

jest.mock('#/state/preferences/languages', () => ({
  getAppLanguageAsContentLanguage: () => '',
  getContentLanguages: () => [],
}))

function post(uri: string) {
  return {post: {uri}} as app.bsky.feed.defs.FeedViewPost
}

describe('HomeFeedAPI', () => {
  it('uses Following and never requests an inherited Discover generator', async () => {
    const call = jest.fn(async (method: unknown) => {
      if (method === app.bsky.feed.getTimeline) {
        return {cursor: undefined, feed: [post('following-post')]}
      }
      throw new Error('Unexpected upstream feed request')
    })
    const api = new HomeFeedAPI({
      client: {did: 'did:web:chapchap.app', call} as unknown as Client,
    })

    await expect(api.fetch({cursor: undefined, limit: 30})).resolves.toEqual({
      cursor: undefined,
      startCursor: undefined,
      feed: [post('following-post')],
    })
    await expect(
      api.fetch({cursor: 'stale-cursor', source: 'discover', limit: 30}),
    ).resolves.toEqual({feed: []})
    await expect(api.peekLatest({source: 'discover'})).resolves.toBeUndefined()

    expect(call.mock.calls.map(([method]) => method)).toEqual([
      app.bsky.feed.getTimeline,
    ])
    expect(call).not.toHaveBeenCalledWith(
      app.bsky.feed.getFeed,
      expect.anything(),
    )
  })
})
