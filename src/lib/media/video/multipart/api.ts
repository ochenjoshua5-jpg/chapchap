import {videoUploadUnavailable} from '#/lib/media/video/unavailable'
import {
  type AbortUploadResponse,
  type FinishUploadResponse,
  type StartUploadResponse,
  type UploadStatusResponse,
} from './types'

export class MultipartUploadError extends Error {
  constructor(
    message: string,
    public error?: string,
    public status?: number,
  ) {
    super(message)
    this.name = 'MultipartUploadError'
  }
}

/**
 * Video multipart routes are not implemented by the ChapChap engine. Keep these
 * exports typed for existing callers, but fail locally instead of sending an
 * unsupported XRPC request.
 */
export function startUpload(_args: {
  token: string
  video: {size: number; mimeType: string}
  name: string
  signal: AbortSignal
}): Promise<StartUploadResponse> {
  return Promise.reject(videoUploadUnavailable())
}

export function finishUpload(
  _jobId: string,
  _token: string,
  _signal: AbortSignal,
): Promise<FinishUploadResponse> {
  return Promise.reject(videoUploadUnavailable())
}

export function getUploadStatus(
  _jobId: string,
  _token: string,
  _signal?: AbortSignal,
): Promise<UploadStatusResponse> {
  return Promise.reject(videoUploadUnavailable())
}

export function abortUpload(
  _jobId: string,
  _token: string,
  _signal?: AbortSignal,
): Promise<AbortUploadResponse> {
  return Promise.reject(videoUploadUnavailable())
}

export function completedStatus(status: UploadStatusResponse) {
  if (
    status.state !== 'completed' ||
    !status.completedJobId ||
    !status.jobStatus
  ) {
    return undefined
  }
  return {
    completedJobId: status.completedJobId,
    jobStatus: status.jobStatus,
  }
}
