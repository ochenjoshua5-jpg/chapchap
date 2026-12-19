import {i18n} from '@lingui/core'
import {type Client} from '@atproto/lex'

import {
  getBlobUploadTimeoutMs,
  uploadBlobWithTimeout,
} from './upload-blob.shared'

beforeAll(() => {
  i18n.load('en', {})
  i18n.activate('en')
})

const makeClient = (uploadBlob: jest.Mock) =>
  ({uploadBlob}) as unknown as Client

describe('blob upload limits and timeouts', () => {
  afterEach(() => {
    jest.useRealTimers()
    delete process.env.EXPO_PUBLIC_BLOB_UPLOAD_TIMEOUT_MS
  })

  it('scales the timeout by whole MiB and keeps it bounded', () => {
    expect(getBlobUploadTimeoutMs(0, 5_000)).toBe(5_000)
    expect(getBlobUploadTimeoutMs(1_000_000, 5_000)).toBe(5_000)
    expect(getBlobUploadTimeoutMs(1_000_001, 5_000)).toBe(10_000)
    expect(getBlobUploadTimeoutMs(100_000_000, 5_000)).toBe(300_000)
  })

  it('refuses an image above 1 MB before sending a request', async () => {
    const uploadBlob = jest.fn()
    const image = new Blob([new Uint8Array(1_000_001)], {type: 'image/jpeg'})

    await expect(
      uploadBlobWithTimeout(makeClient(uploadBlob), image, 'image/jpeg'),
    ).rejects.toThrow('Maximum image size is 1 MB')
    expect(uploadBlob).not.toHaveBeenCalled()
  })

  it('passes the encoding and cancellable timeout signal to lex upload', async () => {
    const blobRef = {$type: 'blob', ref: 'bafkreitest', mimeType: 'image/jpeg'}
    const uploadBlob = jest.fn().mockResolvedValue({body: {blob: blobRef}})
    const image = new Blob(['image'], {type: 'image/jpeg'})
    const signal = new AbortController().signal

    await expect(
      uploadBlobWithTimeout(makeClient(uploadBlob), image, 'image/jpeg', {
        signal,
      }),
    ).resolves.toEqual({blob: blobRef})
    expect(uploadBlob).toHaveBeenCalledWith(
      image,
      expect.objectContaining({
        encoding: 'image/jpeg',
        signal: expect.any(AbortSignal),
      }),
    )
  })

  it('does not start an upload if the caller already cancelled', async () => {
    const uploadBlob = jest.fn()
    const controller = new AbortController()
    controller.abort()

    await expect(
      uploadBlobWithTimeout(
        makeClient(uploadBlob),
        new Blob(['image'], {type: 'image/jpeg'}),
        'image/jpeg',
        {signal: controller.signal},
      ),
    ).rejects.toMatchObject({name: 'AbortError'})
    expect(uploadBlob).not.toHaveBeenCalled()
  })

  it('propagates caller cancellation to an active upload', async () => {
    const controller = new AbortController()
    const uploadBlob = jest.fn((_blob, {signal}: {signal: AbortSignal}) => {
      return new Promise((_, reject) => {
        signal.addEventListener(
          'abort',
          () => {
            const error = new Error('The operation was aborted')
            error.name = 'AbortError'
            reject(error)
          },
          {once: true},
        )
      })
    })
    const pending = uploadBlobWithTimeout(
      makeClient(uploadBlob),
      new Blob(['image'], {type: 'image/jpeg'}),
      'image/jpeg',
      {signal: controller.signal},
    )

    controller.abort()
    await expect(pending).rejects.toMatchObject({name: 'AbortError'})
  })

  it('turns an elapsed timeout into a clear image upload error', async () => {
    jest.useFakeTimers()
    process.env.EXPO_PUBLIC_BLOB_UPLOAD_TIMEOUT_MS = '1000'
    const uploadBlob = jest.fn((_blob, {signal}: {signal: AbortSignal}) => {
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('Aborted')), {
          once: true,
        })
      })
    })
    const pending = uploadBlobWithTimeout(
      makeClient(uploadBlob),
      new Blob(['image'], {type: 'image/jpeg'}),
      'image/jpeg',
    )

    const rejection = expect(pending).rejects.toThrow(
      'Image upload timed out. Check your connection and try again.',
    )
    await jest.advanceTimersByTimeAsync(1_000)
    await rejection
  })
})
