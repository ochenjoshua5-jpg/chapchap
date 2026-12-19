import {type DidString} from '@atproto/syntax'
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals'
import {renderHook} from '@testing-library/react-native'

import {app} from '#/lexicons'
import {useWriteProfileLinks} from './state'
import {type ProfileLink} from './types'

const DID = 'did:plc:kat'
const OLD_URI = `at://${DID}/app.bsky.actor.link/old`
const NEW_URI = `at://${DID}/app.bsky.actor.link/new`

const mockPdsClient = {
  create: jest.fn(async (..._args: unknown[]) => ({
    uri: NEW_URI,
    cid: 'cid-new',
  })),
  delete: jest.fn(async (..._args: unknown[]) => undefined),
  get: jest.fn(async (..._args: unknown[]) => ({
    value: {links: [] as {uri: string; cid: string}[]},
  })),
  put: jest.fn(async (..._args: unknown[]) => ({
    uri: NEW_URI,
    cid: 'cid-new',
  })),
}

jest.mock('#/state/session', () => ({
  usePdsClient: () => mockPdsClient,
}))
jest.mock('#/ageAssurance', () => ({
  useAgeAssurance: () => ({flags: {isAgeRestricted: false}}),
}))
jest.mock('#/state/preferences/moderation-opts', () => ({
  useModerationOpts: () => undefined,
}))
jest.mock('#/lib/api', () => ({uploadBlob: jest.fn()}))
jest.mock('#/lib/media/util', () => ({blobToDataUri: jest.fn()}))
jest.mock('#/state/queries', () => ({STALE: {MINUTES: {ONE: 60_000}}}))
jest.mock('#/state/queries/util', () => ({
  createQueryKey: (key: string, params: object) => [key, params],
}))
jest.mock('#/logger', () => ({
  logger: {debug: jest.fn(), error: jest.fn()},
}))

const oldLink: ProfileLink = {
  url: 'https://example.com',
  title: 'Old title',
  uri: OLD_URI,
  cid: 'cid-old',
}

beforeEach(() => {
  jest.clearAllMocks()
  mockPdsClient.create.mockResolvedValue({uri: NEW_URI, cid: 'cid-new'})
  mockPdsClient.delete.mockResolvedValue(undefined)
  mockPdsClient.get.mockResolvedValue({value: {links: []}})
  mockPdsClient.put.mockResolvedValue({uri: NEW_URI, cid: 'cid-new'})
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe('useWriteProfileLinks', () => {
  it('creates an edited link at a new record key and removes the old record after the profile update', async () => {
    const {result} = renderHook(() => useWriteProfileLinks())
    const written = await result.current(
      DID as DidString,
      [{...oldLink, title: 'New title'}],
      [oldLink],
    )

    expect(mockPdsClient.create).toHaveBeenCalledWith(
      app.bsky.actor.link,
      expect.objectContaining({
        url: oldLink.url,
        title: 'New title',
      }),
      {repo: DID},
    )
    expect(mockPdsClient.put).not.toHaveBeenCalled()
    expect(written.refs).toEqual([{uri: NEW_URI, cid: 'cid-new'}])
    expect(mockPdsClient.delete).not.toHaveBeenCalled()

    await written.deleteRemoved()

    expect(mockPdsClient.delete).toHaveBeenCalledWith(app.bsky.actor.link, {
      repo: DID,
      rkey: 'old',
    })
  })

  it('cleans up new records only when the profile does not reference them', async () => {
    const {result} = renderHook(() => useWriteProfileLinks())
    const written = await result.current(
      DID as DidString,
      [{...oldLink, title: 'New title'}],
      [oldLink],
    )

    mockPdsClient.get.mockResolvedValue({
      value: {links: [{uri: OLD_URI, cid: 'cid-old'}]},
    })
    await written.cleanupUnreferenced()
    expect(mockPdsClient.delete).toHaveBeenCalledWith(app.bsky.actor.link, {
      repo: DID,
      rkey: 'new',
    })

    mockPdsClient.delete.mockClear()
    mockPdsClient.get.mockResolvedValue({
      value: {links: [{uri: NEW_URI, cid: 'cid-new'}]},
    })
    await written.cleanupUnreferenced()
    expect(mockPdsClient.delete).not.toHaveBeenCalled()
  })

  it('cleans up successful creates when another link write fails', async () => {
    const error = new Error('Link write failed')
    mockPdsClient.create.mockImplementation(async (...args: unknown[]) => {
      const record = args[1] as {url: string}
      if (record.url.includes('/failure')) throw error
      return {uri: NEW_URI, cid: 'cid-new'}
    })
    const {result} = renderHook(() => useWriteProfileLinks())

    await expect(
      result.current(
        DID as DidString,
        [
          {url: 'https://example.com/success'},
          {url: 'https://example.com/failure'},
        ],
        [],
      ),
    ).rejects.toBe(error)

    expect(mockPdsClient.delete).toHaveBeenCalledWith(app.bsky.actor.link, {
      repo: DID,
      rkey: 'new',
    })
  })
})
