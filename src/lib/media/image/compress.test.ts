import {i18n} from '@lingui/core'

import {
  IMAGE_SIZE_CONFIG_AVATAR,
  IMAGE_SIZE_CONFIG_BANNER,
  IMAGE_SIZE_CONFIG_POSTS,
} from '#/lib/constants'
import {compressImage, compressImageMeta} from './compress'
import {compressToFit} from './compressToFit'

jest.mock('./compressToFit', () => ({
  compressToFit: jest.fn(),
}))

const mockCompressToFit = jest.mocked(compressToFit)

i18n.load('en', {})
i18n.activate('en')

const image = {
  path: 'file:///image.png',
  width: 1719,
  height: 2576,
  mime: 'image/png',
}

afterEach(() => {
  mockCompressToFit.mockReset()
})

describe('shared image compression', () => {
  it('uses the upload size and dimension targets for avatar, banner, and posts', () => {
    expect(IMAGE_SIZE_CONFIG_AVATAR).toEqual({
      maxDimension: 1_000,
      maxSize: 1_000_000,
    })
    expect(IMAGE_SIZE_CONFIG_BANNER).toEqual({
      maxDimension: 3_000,
      maxSize: 1_000_000,
    })
    expect(IMAGE_SIZE_CONFIG_POSTS).toEqual({
      maxDimension: 3_000,
      maxSize: 1_000_000,
    })
  })

  it('always re-encodes a picked image and preserves the target settings', async () => {
    const compressed = {
      ...image,
      path: 'file:///compressed.jpg',
      mime: 'image/jpeg',
      size: 500_000,
    }
    mockCompressToFit.mockResolvedValue(compressed)

    await expect(
      compressImageMeta(image, IMAGE_SIZE_CONFIG_AVATAR),
    ).resolves.toBe(compressed)
    expect(mockCompressToFit).toHaveBeenCalledWith(
      image,
      IMAGE_SIZE_CONFIG_AVATAR,
    )
  })

  it('uses the edited image when a composer image has a transformation', async () => {
    const transformed = {...image, width: 1000, height: 1000, size: 500_000}
    mockCompressToFit.mockResolvedValue(transformed)

    await compressImage(
      {source: {...image, id: 'source'}, transformed, alt: ''},
      IMAGE_SIZE_CONFIG_POSTS,
    )

    expect(mockCompressToFit).toHaveBeenCalledWith(
      transformed,
      IMAGE_SIZE_CONFIG_POSTS,
    )
  })

  it('turns an unfit image into a precise size error', async () => {
    mockCompressToFit.mockRejectedValue(new Error('Unable to compress image'))

    await expect(
      compressImageMeta(image, IMAGE_SIZE_CONFIG_AVATAR),
    ).rejects.toThrow(
      'This image is too large after compression. Maximum size is 1 MB.',
    )
  })

  it('reports unsupported or unreadable image formats clearly', async () => {
    mockCompressToFit.mockRejectedValue(new Error('decoder failed'))

    await expect(
      compressImageMeta(image, IMAGE_SIZE_CONFIG_AVATAR),
    ).rejects.toThrow(
      'This image format is not supported or could not be opened. Choose a JPEG, PNG, or WebP image.',
    )
  })
})
