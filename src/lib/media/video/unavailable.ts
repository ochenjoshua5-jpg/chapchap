import {UnsupportedFeatureError} from '#/lib/errors'

/** Create a consistent local error for video operations with no backend. */
export function videoUploadUnavailable() {
  return new UnsupportedFeatureError('video uploads', {
    message: 'Video and GIF uploads are currently unavailable.',
  })
}
