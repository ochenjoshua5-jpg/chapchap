import {videoUploadUnavailable} from '#/lib/media/video/unavailable'
import {type UploadPartFn} from './types'

/** Video part uploads are disabled until ChapChap provides a video backend. */
export function createUploadPart(
  _jobId: string,
  _getToken: (forceRefresh?: boolean) => Promise<string>,
): UploadPartFn {
  return async _args => {
    throw videoUploadUnavailable()
  }
}
