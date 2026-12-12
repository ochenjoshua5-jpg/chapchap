import {type Client} from '@atproto/lex'

import {CHAPCHAP_SCHOOL_FEED_URI} from '#/lib/constants'
import {CustomFeedAPI as FollowingV2CustomFeedAPI} from '#/features/followingV2/home/api/custom'
import {CustomFeedAPI as LegacyCustomFeedAPI} from './custom'

jest.mock('#/state/preferences/languages', () => ({
  getAppLanguageAsContentLanguage: () => '',
  getContentLanguages: () => [],
}))

jest.mock('#/analytics/identifiers', () => ({
  getDeviceId: () => undefined,
  getSessionId: () => undefined,
}))

jest.mock('#/storage', () => ({
  device: {
    get: jest.fn(([key]) =>
      key === 'geolocationServiceResponse'
        ? {countryCode: 'JP', regionCode: '13', city: '東京', ip: '192.0.2.1'}
        : undefined,
    ),
  },
}))

const fetchMock = jest.spyOn(global, 'fetch')
beforeEach(() => fetchMock.mockReset())
afterAll(() => fetchMock.mockRestore())

const thirdPartyFeed = 'at://did:example:feed/app.bsky.feed.generator/test'
describe.each([
  ['legacy', LegacyCustomFeedAPI],
  ['following v2', FollowingV2CustomFeedAPI],
] as const)('CustomFeedAPI (%s)', (_name, CustomFeedAPI) => {
  it.each([CHAPCHAP_SCHOOL_FEED_URI, thirdPartyFeed] as const)(
    'does not send platform or geolocation headers for authenticated fetches and peeks: %s',
    async feed => {
      const call = jest.fn().mockResolvedValue({feed: []})
      const api = new CustomFeedAPI({
        client: {did: 'did:plc:test', call} as unknown as Client,
        feedParams: {feed},
        userInterests: 'music',
      })

      await api.fetch({cursor: undefined, limit: 10})
      await api.peekLatest()

      const headers = {headers: {'Accept-Language': ''}}
      expect(call).toHaveBeenNthCalledWith(
        1,
        expect.anything(),
        expect.anything(),
        {signal: undefined, ...headers},
      )
      expect(call).toHaveBeenNthCalledWith(
        2,
        expect.anything(),
        expect.anything(),
        headers,
      )
    },
  )

  it('passes the abort signal to authenticated requests', async () => {
    const call = jest.fn().mockResolvedValue({feed: []})
    const client = {
      did: 'did:plc:test',
      call,
    } as unknown as Client
    const api = new CustomFeedAPI({
      client,
      feedParams: {
        feed: 'at://did:example:feed/app.bsky.feed.generator/test',
      },
    })
    const signal = new AbortController().signal

    await api.fetch({cursor: undefined, limit: 10, signal})

    expect(call).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({signal}),
    )
  })

  it.each([CHAPCHAP_SCHOOL_FEED_URI, thirdPartyFeed] as const)(
    'does not make network requests for logged-out reads: %s',
    async feed => {
      const api = new CustomFeedAPI({
        client: {did: undefined} as unknown as Client,
        feedParams: {feed},
      })

      await expect(api.fetch({cursor: undefined, limit: 10})).resolves.toEqual({
        feed: [],
      })
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )
})
