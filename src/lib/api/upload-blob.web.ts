import {type BlobRef, type Client} from '@atproto/lex'

import {
  type BlobUploadOptions,
  uploadBlobWithTimeout,
} from './upload-blob.shared'

export type {BlobUploadOptions} from './upload-blob.shared'

/**
 * @note It is recommended, on web, to use the `file` instance of the file
 * selector input element, rather than a `data:` URL, to avoid
 * loading the file into memory. `File` extends `Blob` "file" instances can
 * be passed directly to this function.
 *
 * @param encoding Passed as the lex upload option (NEVER a content-type header
 * - lex-client throws if the encoding is set via headers).
 */
export async function uploadBlob(
  client: Client,
  input: string | Blob,
  encoding?: string,
  options: BlobUploadOptions = {},
): Promise<{blob: BlobRef}> {
  options.signal?.throwIfAborted()
  if (
    typeof input === 'string' &&
    (input.startsWith('data:') || input.startsWith('blob:'))
  ) {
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
