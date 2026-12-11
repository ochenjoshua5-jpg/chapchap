import {type Client} from '@atproto/lex'
import {type I18n} from '@lingui/core'

import {type CompressedVideo} from '#/lib/media/video/types'
import {videoUploadUnavailable} from '#/lib/media/video/unavailable'
import {type app} from '#/lexicons'

/** Fail locally until the ChapChap engine has a video upload backend. */
export function uploadVideo(_options: {
  video: CompressedVideo
  client: Client
  /** The account's PDS/dispatch URL, retained for compatibility with callers. */
  dispatchUrl: string | URL
  setProgress: (progress: number) => void
  signal: AbortSignal
  i18n: I18n
}): Promise<app.bsky.video.defs.JobStatus> {
  return Promise.reject(videoUploadUnavailable())
}
