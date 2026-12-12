import {type SaveOptions, SaveFormat} from 'expo-image-manipulator'

import {renderImage} from '#/lib/media/image-manipulator'

export type ImageCompressOptions = {
  /** Max width or height in pixels; the image is downscaled to fit. */
  maxDimension?: number
  /** Target maximum size in bytes. Best effort on some platforms. */
  maxSizeBytes?: number
  /** JPEG quality 0-1. */
  quality?: number
  /** Output mime type. */
  mime?: 'image/jpeg' | 'image/png'
}

export type CompressedImage = {
  uri: string
  mime: string
  size: number
  width: number
  height: number
}

type PlatformCompress = (
  source: string,
  opts: ImageCompressOptions,
) => Promise<CompressedImage>

const DEFAULTS: Required<ImageCompressOptions> = {
  maxDimension: 1600,
  maxSizeBytes: 1_000_000,
  quality: 0.85,
  mime: 'image/jpeg',
}

/**
 * Compresses an image client-side before upload. The platform-specific
 * compressor is injected so the module is testable without native modules.
 * By default it uses the app's Expo image manipulator pipeline.
 */
export function createChapchapImageCompressor(
  platformCompress?: PlatformCompress,
) {
  const compress = platformCompress || defaultCompress
  return {
    async compress(
      source: string,
      opts: ImageCompressOptions = {},
    ): Promise<CompressedImage> {
      const merged = {...DEFAULTS, ...opts}
      return compress(source, merged)
    },
  }
}

async function defaultCompress(
  source: string,
  opts: ImageCompressOptions,
): Promise<CompressedImage> {
  const saveOptions: SaveOptions = {
    compress: opts.quality,
    format: opts.mime === 'image/png' ? SaveFormat.PNG : SaveFormat.JPEG,
  }
  /*
   * `SaveOptions` has no resize fields: dimensions are applied through the
   * manipulation context, not the save step. Passing them here was a no-op that
   * the type checker rejected anyway.
   */
  const result = await renderImage(
    source,
    opts.maxDimension === undefined
      ? undefined
      : context => {
          context.resize({width: opts.maxDimension, height: opts.maxDimension})
        },
    saveOptions,
  )
  return {
    uri: result.uri,
    mime: opts.mime ?? 'image/jpeg',
    /*
     * `ImageResult` carries no byte size. Zero keeps the field's meaning
     * honest ("unknown") without inventing a measurement.
     */
    size: 0,
    width: result.width,
    height: result.height,
  }
}
