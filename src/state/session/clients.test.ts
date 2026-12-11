import {AGE_ASSURANCE_ENABLED} from '#/ageAssurance/const'
import {app, com} from '#/lexicons'
import {i18n} from '@lingui/core'
import {cleanError} from '#/lib/strings/errors'
import {getPublicAppviewClient} from './clients'
import {networkAwareFetch} from './network'
import {jsonResponse} from '#/chapchap-engine/http'

jest.mock('#/lib/supabaseConfig', () => ({
  assertSupabaseConfig: () => ({
    url: 'https://project.supabase.test',
    anonKey: 'anon-key',
  }),
}))

jest.mock('./network', () => ({networkAwareFetch: jest.fn()}))

// `cleanError` returns translated copy, so a locale has to be active. With no
// catalog loaded, Lingui falls back to the source message.
beforeAll(() => {
  i18n.loadAndActivate({locale: 'en', messages: {}})
})

const fetchMock = networkAwareFetch as jest.MockedFunction<
  typeof networkAwareFetch
>

describe('the logged-out client', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    fetchMock.mockResolvedValue(jsonResponse([{handle_suffix: 'naalya.ug'}]))
    global.fetch = jest.fn(() => {
      throw new Error('global fetch must not be used')
    }) as unknown as typeof fetch
  })

  it('sends no request at all for a feed read', async () => {
    const client = getPublicAppviewClient()

    await expect(
      client.call(app.bsky.feed.getTimeline, {limit: 1}),
    ).rejects.toThrow('Sign in to continue')

    expect(fetchMock).not.toHaveBeenCalled()
    expect(global.fetch).not.toHaveBeenCalled()
  })

  if (!AGE_ASSURANCE_ENABLED) {
    it('serves a no-restrictions age config locally', async () => {
      const client = getPublicAppviewClient()

      const config = await client.call(app.bsky.ageassurance.getConfig)

      expect(config.regions).toEqual([])
      expect(fetchMock).not.toHaveBeenCalled()
      expect(global.fetch).not.toHaveBeenCalled()
    })
  }

  it('answers every data read with the same friendly, local error', async () => {
    const client = getPublicAppviewClient()

    const reads = [
      () =>
        client.call(app.bsky.feed.getAuthorFeed, {
          actor: 'did:plc:someone',
          limit: 1,
        }),
      () => client.call(app.bsky.actor.getProfile, {actor: 'did:plc:someone'}),
      () => client.call(app.bsky.feed.getFeedGenerators, {feeds: []}),
    ]

    for (const read of reads) {
      await expect(read()).rejects.toThrow('Sign in to continue')
    }

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('never surfaces a raw 501 to the user', async () => {
    const client = getPublicAppviewClient()
    const error = await client
      .call(app.bsky.feed.getTimeline, {limit: 1})
      .catch(e => e)

    const text = cleanError(error)
    expect(text).toBe('Sign in to continue')
    expect(text).not.toMatch(/not implemented/i)
  })

  it('still lets the session endpoints it needs through to the engine', async () => {
    const client = getPublicAppviewClient()

    // describeServer is the pre-auth call the app makes before a token exists.
    const res = await client.call(com.atproto.server.describeServer)

    expect(res).toHaveProperty('did')
    expect(fetchMock).toHaveBeenCalled()
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(
      /\/rest\/v1\/chapchap_schools/,
    )
  })
})
