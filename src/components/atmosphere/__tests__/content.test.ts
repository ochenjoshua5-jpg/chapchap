import {type app} from '#/lexicons'
import {getGalleryImages, MAX_GALLERY_IMAGES} from '../content'

const gallery = {
  uri: 'https://example.test/gallery',
  title: 'Gallery',
  description: '',
  createdAt: '2026-12-17T00:00:00.000Z',
  items: Array.from({length: 8}, (_, index) => ({
    $type: 'app.bsky.embed.external#viewGalleryImage' as const,
    thumbnail: `https://example.test/${index}.jpg` as const,
    fullsize: `https://example.test/${index}.jpg` as const,
    aspectRatio: {width: 1, height: 1},
  })),
} satisfies app.bsky.embed.external.ViewGallery

it('shows at most four supported gallery images', () => {
  expect(MAX_GALLERY_IMAGES).toBe(4)
  expect(getGalleryImages(gallery)).toHaveLength(4)
})
