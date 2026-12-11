import {type Client} from '@atproto/lex'

import {type CompressedVideo} from '#/lib/media/video/types'
import {videoUploadUnavailable} from '#/lib/media/video/unavailable'
import {type app} from '#/lexicons'

/**
 * The ChapChap engine does not yet provide a video upload service. Preserve the
 * multipart API's type contract while failing before token minting or I/O.
 */
export function uploadVideoMultipart(_options: {
  video: CompressedVideo
  client: Client
  dispatchUrl: string | URL
  setProgress: (progress: number) => void
  signal: AbortSignal
}): Promise<app.bsky.video.defs.JobStatus> {
  return Promise.reject(videoUploadUnavailable())
}
