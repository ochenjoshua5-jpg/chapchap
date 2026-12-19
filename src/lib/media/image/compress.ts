import {t} from '@lingui/core/macro'

import {createLimit} from '#/lib/async/limit'
import {compressToFit} from '#/lib/media/image/compressToFit'
import {formatUploadSize} from '#/lib/media/image/formatSize'
import {type PickerImage} from '#/lib/media/picker.shared'
import {type ComposerImage, type ImageMeta} from '#/state/gallery'

/*
 * Each image being compressed holds at least one full-size decoded bitmap
 * (about 48 MB for a 12 MP photo), so compressing a 10-image gallery all at
 * once is enough to get the app killed for memory (APP-3190).
 */
const MAX_CONCURRENT_COMPRESSIONS = 2
const limit = createLimit(MAX_CONCURRENT_COMPRESSIONS)

/**
 * Compresses an image to fit within `maxDimension` and `maxSize`. At most
 * {@link MAX_CONCURRENT_COMPRESSIONS} images are compressed at once across the
 * app, so callers can start them all in parallel.
 */
export function compressImage(
  img: ComposerImage,
  opts: {maxDimension: number; maxSize: number},
): Promise<PickerImage> {
  return compressImageMeta(img.transformed || img.source, opts)
}

/** Compress a picked image before it becomes a composer image. */
export function compressImageMeta(
  image: ImageMeta,
  opts: {maxDimension: number; maxSize: number},
): Promise<PickerImage> {
  return limit(async () => {
    try {
      return await compressToFit(image, opts)
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw error
      }
      if (
        error instanceof Error &&
        /unable to compress image/i.test(error.message)
      ) {
        throw new Error(
          t`This image is too large after compression. Maximum size is ${formatUploadSize(opts.maxSize)}.`,
        )
      }
      throw new Error(
        t`This image format is not supported or could not be opened. Choose a JPEG, PNG, or WebP image.`,
      )
    }
  })
}
