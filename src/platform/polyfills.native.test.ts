import {TID} from '@atproto/common-web'
import {isValidTid} from '@atproto/syntax'

describe('native crypto polyfills without Hermes Web Crypto globals', () => {
  const originalCrypto = globalThis.crypto

  afterEach(() => {
    jest.resetModules()
    jest.dontMock('react-native-get-random-values')
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: originalCrypto,
      writable: true,
    })
  })

  it('provides random UUID rkeys and TIDs when crypto starts undefined', () => {
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: undefined,
      writable: true,
    })
    jest.resetModules()
    jest.doMock('react-native-get-random-values', () => {
      Object.defineProperty(globalThis, 'crypto', {
        configurable: true,
        value: {
          getRandomValues(bytes: Uint8Array) {
            for (let i = 0; i < bytes.length; i++) bytes[i] = i
            return bytes
          },
        },
        writable: true,
      })
      return {}
    })

    jest.isolateModules(() => {
      require('./polyfills.native')
      const nativeCrypto = globalThis.crypto as Crypto & {
        randomUUID: () => string
      }
      const rkey = nativeCrypto.randomUUID()
      expect(rkey).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      )
      expect(isValidTid(TID.nextStr())).toBe(true)
    })
  })
})
