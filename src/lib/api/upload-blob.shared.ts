import {type BlobRef, type Client, type EncodingString} from '@atproto/lex'
import {t} from '@lingui/core/macro'

import {MAX_IMAGE_UPLOAD_SIZE_BYTES} from '#/lib/constants'
import {formatUploadSize} from '#/lib/media/image/formatSize'

export type BlobUploadOptions = {
  /** Cancel the request when the user cancels publishing. */
  signal?: AbortSignal
}

type UploadBlobResult = {blob: BlobRef}

const DEFAULT_BLOB_UPLOAD_TIMEOUT_MS = 30_000
const MAX_BLOB_UPLOAD_TIMEOUT_MS = 5 * 60_000
const ONE_MEGABYTE = 1_000_000

/**
 * Scale the configured base timeout by whole MiB so larger uploads get enough
 * time on slow mobile connections while every request remains bounded.
 */
export function getBlobUploadTimeoutMs(
  sizeBytes: number,
  baseTimeoutMs = getConfiguredBaseTimeoutMs(),
) {
  const safeBase =
    Number.isFinite(baseTimeoutMs) && baseTimeoutMs > 0
      ? baseTimeoutMs
      : DEFAULT_BLOB_UPLOAD_TIMEOUT_MS
  const sizeMultiplier = Math.max(
    1,
    Math.ceil(Math.max(sizeBytes, 0) / ONE_MEGABYTE),
  )
  return Math.min(safeBase * sizeMultiplier, MAX_BLOB_UPLOAD_TIMEOUT_MS)
}

function getConfiguredBaseTimeoutMs() {
  const configured = Number(process.env.EXPO_PUBLIC_BLOB_UPLOAD_TIMEOUT_MS)
  return Number.isFinite(configured) && configured >= 1_000
    ? configured
    : DEFAULT_BLOB_UPLOAD_TIMEOUT_MS
}

/** Upload one blob with bounded time, cancellation, and size validation. */
export async function uploadBlobWithTimeout(
  client: Client,
  blob: Blob,
  encoding: string | undefined,
  options: BlobUploadOptions = {},
): Promise<UploadBlobResult> {
  options.signal?.throwIfAborted()
  const mimeType = encoding || blob.type
  const isImage = mimeType.toLowerCase().startsWith('image/')
  if (isImage && blob.size > MAX_IMAGE_UPLOAD_SIZE_BYTES) {
    throw new Error(
      t`This image is too large to upload. Maximum image size is ${formatUploadSize(MAX_IMAGE_UPLOAD_SIZE_BYTES)}.`,
    )
  }

  const controller = new AbortController()
  let timedOut = false
  const abortFromCaller = () => controller.abort()
  if (options.signal?.aborted) {
    controller.abort()
  } else {
    options.signal?.addEventListener('abort', abortFromCaller, {once: true})
  }
  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, getBlobUploadTimeoutMs(blob.size))

  try {
    const response = await client.uploadBlob(blob, {
      encoding: encoding as EncodingString | undefined,
      signal: controller.signal,
    })
    options.signal?.throwIfAborted()
    return {blob: response.body.blob}
  } catch (error) {
    if (timedOut) {
      throw new Error(
        isImage
          ? t`Image upload timed out. Check your connection and try again.`
          : t`Upload timed out. Check your connection and try again.`,
      )
    }
    throw error
  } finally {
    clearTimeout(timeout)
    options.signal?.removeEventListener('abort', abortFromCaller)
  }
}
