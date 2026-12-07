import {logger} from '#/logger'

/** Keep the provider URL intact; there is no ChapChap GIF CDN proxy. */
export function gifPreviewUrl(gifUrl: string) {
  try {
    return new URL(gifUrl).href
  } catch {
    logger.debug('invalid url passed to gifPreviewUrl()')
    return ''
  }
}
