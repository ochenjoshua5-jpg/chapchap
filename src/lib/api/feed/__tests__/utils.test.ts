import {Platform} from 'react-native'
import {getCalendars} from 'expo-localization'
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals'

import {CHAPCHAP_SCHOOL_FEED_URI} from '#/lib/constants'
import {type UsePreferencesQueryResponse} from '#/state/queries/preferences'
import {device} from '#/storage'

jest.mock('#/env', () => ({IS_WEB: false}))
jest.mock('#/storage', () => ({device: {get: jest.fn()}}))

import {
  aggregateUserInterests,
  createBskyFeedHeaders,
  createBskyTopicsHeader,
} from '../utils'

beforeEach(() => {
  jest.mocked(device.get).mockReset()
  jest.mocked(getCalendars).mockClear()
  jest.replaceProperty(Platform, 'OS', 'ios')
})
afterEach(() => {
  jest.restoreAllMocks()
})

describe('createBskyFeedHeaders', () => {
  it('does not add upstream-specific headers for any feed', () => {
    expect(createBskyFeedHeaders(CHAPCHAP_SCHOOL_FEED_URI)).toEqual({})
    expect(
      createBskyFeedHeaders(
        'at://did:example:feed/app.bsky.feed.generator/test',
      ),
    ).toEqual({})
    expect(device.get).not.toHaveBeenCalled()
    expect(getCalendars).not.toHaveBeenCalled()
  })
})

function calendar(timeZone: string | null) {
  return {calendar: null, uses24hourClock: null, firstWeekday: null, timeZone}
}

function preferences(
  interests: Pick<
    UsePreferencesQueryResponse['interests'],
    'tags' | 'updatedAt'
  >,
) {
  return {interests} as UsePreferencesQueryResponse
}

describe('aggregateUserInterests', () => {
  it('appends the update timestamp after a semicolon', () => {
    expect(
      createBskyTopicsHeader(
        aggregateUserInterests(
          preferences({
            tags: ['animals', 'music'],
            updatedAt: '2026-09-03T17:00:00.000Z',
          }),
        ),
      ),
    ).toEqual({
      'x-atproto-bsky-topics': 'animals,music;2026-09-03T17:00:00.000Z',
    })
  })

  it('supports interests created before update timestamps were recorded', () => {
    expect(aggregateUserInterests(preferences({tags: ['animals']}))).toBe(
      'animals',
    )
  })

  it('passes the timestamp when the user has no selected interests', () => {
    expect(
      aggregateUserInterests(
        preferences({
          tags: [],
          updatedAt: '2026-09-03T17:00:00.000Z',
        }),
      ),
    ).toBe(';2026-09-03T17:00:00.000Z')
  })
})
