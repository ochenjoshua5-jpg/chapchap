import {type Client} from '@atproto/lex'
import {type I18n} from '@lingui/core'

import {videoUploadUnavailable} from '#/lib/media/video/unavailable'

/** No ChapChap video service is available to provide upload limits. */
export function getVideoUploadLimits(
  _client: Client,
  _i18n: I18n,
): Promise<never> {
  return Promise.reject(videoUploadUnavailable())
}
