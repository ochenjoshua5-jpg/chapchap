import uuid from 'react-native-uuid'
import {File, Paths} from 'expo-file-system'
import {type BlobRef, type Client} from '@atproto/lex'

import {safeDelete} from '#/lib/media/manip'
import {
  type BlobUploadOptions,
  uploadBlobWithTimeout,
} from './upload-blob.shared'

export type {BlobUploadOptions} from './upload-blob.shared'

/**
 * @param encoding Allows overriding the blob's type. Passed as the lex upload
 * option (NEVER a content-type header - lex-client throws if the encoding is
 * set via headers).
 */
export async function uploadBlob(
  client: Client,
  input: string | Blob,
  encoding?: string,
  options: BlobUploadOptions = {},
): Promise<{blob: BlobRef}> {
  options.signal?.throwIfAborted()
  if (typeof input === 'string' && input.startsWith('file:')) {
    const blob = await asBlob(input, options.signal)
    return uploadBlobWithTimeout(client, blob, encoding, options)
  }

  if (typeof input === 'string' && input.startsWith('/')) {
    const blob = await asBlob(`file://${input}`, options.signal)
    return uploadBlobWithTimeout(client, blob, encoding, options)
  }

  if (typeof input === 'string' && input.startsWith('data:')) {
    const blob = await fetch(input, {signal: options.signal}).then(r =>
      r.blob(),
    )
    return uploadBlobWithTimeout(client, blob, encoding, options)
  }

  if (input instanceof Blob) {
    return uploadBlobWithTimeout(client, input, encoding, options)
  }

  throw new TypeError(`Invalid uploadBlob input: ${typeof input}`)
}

async function asBlob(uri: string, signal?: AbortSignal): Promise<Blob> {
  return withSafeFile(uri, async safeUri => {
    // Note
    // Android does not support `fetch()` on `file://` URIs. for this reason, we
    // use XMLHttpRequest instead of simply calling:

    // return fetch(safeUri.replace('file:///', 'file:/')).then(r => r.blob())

    return await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      const cleanup = () => signal?.removeEventListener('abort', abort)
      const rejectAborted = () => {
        const error = new Error('The operation was aborted')
        error.name = 'AbortError'
        cleanup()
        reject(error)
      }
      const abort = () => {
        xhr.abort()
        rejectAborted()
      }
      xhr.onload = () => {
        cleanup()
        resolve(xhr.response)
      }
      xhr.onerror = () => {
        cleanup()
        reject(new Error('Failed to load blob'))
      }
      xhr.onabort = rejectAborted
      xhr.responseType = 'blob'
      if (signal?.aborted) {
        rejectAborted()
        return
      }
      signal?.addEventListener('abort', abort, {once: true})
      xhr.open('GET', safeUri, true)
      xhr.send(null)
    })
  })
}

// HACK
// React native has a bug that inflates the size of jpegs on upload
// we get around that by renaming the file ext to .bin
// see https://github.com/facebook/react-native/issues/27099
// -prf
async function withSafeFile<T>(
  uri: string,
  fn: (path: string) => Promise<T>,
): Promise<T> {
  if (uri.endsWith('.jpeg') || uri.endsWith('.jpg')) {
    // Since we don't "own" the file, we should avoid renaming or modifying it.
    // Instead, let's copy it to a temporary file and use that (then remove the
    // temporary file).
    const newPath = new File(Paths.cache, `${uuid.v4()}.bin`).uri
    try {
      await new File(uri).copy(new File(newPath))
    } catch {
      // Failed to copy the file, just use the original
      return await fn(uri)
    }
    try {
      return await fn(newPath)
    } finally {
      // Remove the temporary file
      safeDelete(newPath)
    }
  } else {
    return fn(uri)
  }
}
