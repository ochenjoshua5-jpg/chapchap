import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals'

const mockDeviceGet = jest.fn((..._args: unknown[]) => undefined)
const mockDeviceSet = jest.fn((..._args: unknown[]) => undefined)

jest.mock('#/storage', () => ({
  device: {
    get: mockDeviceGet,
    set: mockDeviceSet,
  },
}))
jest.mock('#/geolocation/debug', () => ({enabled: false}))
jest.mock('#/geolocation/logger', () => ({
  logger: {debug: jest.fn(), info: jest.fn()},
}))
jest.mock('#/lib/async/retry', () => ({
  networkRetry: jest.fn(() => Promise.resolve(undefined)),
}))

import {GEOLOCATION_SERVICE_URL} from '#/geolocation/const'
import {resolve} from './service'

describe('geolocation startup resolution', () => {
  const originalFetch = globalThis.fetch
  let fetchMock: jest.Mock<typeof fetch>

  beforeEach(() => {
    mockDeviceGet.mockReset().mockReturnValue(undefined)
    mockDeviceSet.mockReset()
    fetchMock = jest.fn<typeof fetch>(() => new Promise<Response>(() => {}))
    globalThis.fetch = fetchMock
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('returns without waiting for a slow geolocation service', async () => {
    await expect(resolve()).resolves.toBeUndefined()

    expect(fetchMock).toHaveBeenCalledWith(GEOLOCATION_SERVICE_URL)
    expect(mockDeviceSet).not.toHaveBeenCalled()
  })
})
