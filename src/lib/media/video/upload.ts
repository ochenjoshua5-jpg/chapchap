import {type Client} from '@atproto/lex'
import {type I18n} from '@lingui/core'
import {msg} from '@lingui/core/macro'

import {AbortError} from '#/lib/async/cancelable'
import {isChapchapSurfaceEnabled} from '#/lib/chapchap-surfaces'
import {UploadLimitError} from '#/lib/media/video/errors'
import {type CompressedVideo} from '#/lib/media/video/types'

/**
 * Uploads a composed video and returns the processed blob.
 *
 * This backend has no video service, so `app.bsky.video.*` is unimplemented and
 * the whole upload path is unreachable: the media picker is images-only, and a
 * share-extension handoff lands here only to be refused. Refusing here - the one
 * function every upload goes through - is what guarantees no request can leave
 * the app for the video service while the surface is off. The composer turns
 * this into its normal upload-error state, so the UI keeps its shape.
 */
export async function uploadVideo({
  signal,
  i18n,
}: {
  video: CompressedVideo
  client: Client
  /** The account's PDS/dispatch URL, for the uploadBlob service-auth token. */
  dispatchUrl: string | URL
  setProgress: (progress: number) => void
  signal: AbortSignal
  i18n: I18n
}): Promise<never> {
  if (signal.aborted) {
    throw new AbortError()
  }
  if (!isChapchapSurfaceEnabled('video')) {
    throw new UploadLimitError(
      i18n._(
        msg`Video uploads aren't available yet. Images and text post normally.`,
      ),
    )
  }
  throw new UnsupportedVideoError()
}

/**
 * Reached only when the video surface is switched back on without a backend to
 * serve it. Thrown rather than attempting a request so the failure is local and
 * legible instead of a 501 from the engine.
 */
class UnsupportedVideoError extends Error {
  constructor() {
    super('No video service is configured for this deployment')
    this.name = 'UnsupportedVideoError'
  }
}
