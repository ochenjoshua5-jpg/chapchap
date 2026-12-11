import {createChapchapImageCompressor, type ImageCompressOptions} from './image'

describe('ChapChap image compression', () => {
  it('merges defaults and delegates to the platform compressor', async () => {
    const received: Array<{source: string; opts: ImageCompressOptions}> = []
    const platformCompress = jest.fn(
      (source: string, opts: ImageCompressOptions) => {
        received.push({source, opts})
        return Promise.resolve({
          uri: 'file://compressed.jpg',
          mime: 'image/jpeg',
          size: 12345,
          width: 800,
          height: 600,
        })
      },
    )
    const compress = createChapchapImageCompressor(platformCompress)

    const out = await compress.compress('file://original.jpg', {
      maxDimension: 800,
    })

    expect(platformCompress).toHaveBeenCalledTimes(1)
    expect(received[0].source).toBe('file://original.jpg')
    expect(received[0].opts).toMatchObject({
      maxDimension: 800,
      maxSizeBytes: 1_000_000,
      quality: 0.85,
      mime: 'image/jpeg',
    })
    expect(out).toEqual({
      uri: 'file://compressed.jpg',
      mime: 'image/jpeg',
      size: 12345,
      width: 800,
      height: 600,
    })
  })

  it('overrides defaults when provided', async () => {
    const platformCompress = jest.fn(
      (_source: string, _opts: ImageCompressOptions) =>
        Promise.resolve({
          uri: 'file://out.png',
          mime: 'image/png',
          size: 1,
          width: 1,
          height: 1,
        }),
    )
    const compress = createChapchapImageCompressor(platformCompress)
    await compress.compress('file://x.jpg', {mime: 'image/png', quality: 0.5})
    expect(platformCompress).toHaveBeenLastCalledWith(
      'file://x.jpg',
      expect.objectContaining({
        mime: 'image/png',
        quality: 0.5,
        maxDimension: 1600,
      }),
    )
  })
})
