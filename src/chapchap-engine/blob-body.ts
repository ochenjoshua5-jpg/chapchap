/**
 * Normalise an XRPC request body into bytes.
 *
 * `com.atproto.repo.uploadBlob` takes a `*∕*` payload, so what arrives in
 * `init.body` depends entirely on the caller and the platform:
 *
 *   - `@atproto/lex-client` forwards whatever it was given. `upload-blob.ts`
 *     hands it a `Blob` (including React Native's Blob, which is *not* backed by
 *     an ArrayBuffer the way the web one is).
 *   - React Native's `fetch`/Blob polyfills pass `Blob`, arbitrary
 *     `ArrayBufferView`s, and occasionally a `ReadableStream`.
 *   - A typed array created in another realm (a WebView, a worker, a
 *     `structuredClone`) fails `instanceof` against this realm's constructors.
 *
 * The previous implementation accepted only `ArrayBuffer`, `Uint8Array` and
 * `string`, and replied 400 "Blob body required" to everything else - which is
 * exactly what a Blob from `upload-blob.ts` got, so attaching a photo always
 * failed. It also used a `Uint8Array`'s whole `buffer`, ignoring
 * `byteOffset`/`byteLength`, so a subarray uploaded the wrong bytes.
 *
 * Everything here works structurally (`ArrayBuffer.isView`,
 * `Symbol.toStringTag`, duck typing) rather than by `instanceof`, so cross-realm
 * values are accepted. Only a body that is absent, empty or genuinely
 * unsupported is rejected.
 */

/** A 400 response body, shaped like the AT Protocol error envelope. */
export type BlobBodyError = {
  error: 'InvalidRequest'
  message: string
}

export type BlobBodyResult =
  {ok: true; bytes: Uint8Array} | {ok: false; error: BlobBodyError}

/**
 * The largest blob this engine will store. Supabase's PostgREST/Postgres path
 * is the real constraint (a base64 `bytea` row), and photos are already
 * compressed client-side to well under this. The point is a clear refusal
 * rather than an out-of-memory crash while spreading the bytes into `btoa`.
 */
export const MAX_BLOB_BYTES = 20 * 1024 * 1024

function invalid(message: string): BlobBodyResult {
  return {ok: false, error: {error: 'InvalidRequest', message}}
}

/** `[object Uint8Array]` -> `Uint8Array`, without trusting `instanceof`. */
function tagOf(value: unknown): string {
  return Object.prototype.toString.call(value).slice(8, -1)
}

/**
 * Copy a view's own bytes. `buffer.slice()` would be wrong: it copies from the
 * start of the backing store, not from `byteOffset`.
 */
function bytesOfView(view: ArrayBufferView): Uint8Array {
  const {buffer, byteOffset, byteLength} = view
  if (
    buffer instanceof ArrayBuffer &&
    byteOffset === 0 &&
    byteLength === buffer.byteLength
  ) {
    // Already exactly the bytes we want; copying would double peak memory.
    return new Uint8Array(buffer, 0, byteLength)
  }
  const out = new Uint8Array(byteLength)
  out.set(new Uint8Array(buffer, byteOffset, byteLength))
  return out
}

function isBlobLike(value: unknown): value is Blob {
  if (value == null || typeof value !== 'object') return false
  const tag = tagOf(value)
  if (tag !== 'Blob' && tag !== 'File') return false
  // React Native's Blob has `size`/`type` and a `slice`, and historically no
  // `arrayBuffer()`. Only the read path below needs to branch.
  return typeof (value as Blob).size === 'number'
}

function isStreamLike(value: unknown): value is ReadableStream<Uint8Array> {
  if (value == null || typeof value !== 'object') return false
  const stream = value as ReadableStream<Uint8Array>
  return typeof stream.getReader === 'function'
}

/**
 * Read a Blob's bytes. `Blob.arrayBuffer()` is the happy path; React Native's
 * Blob predates it, so fall back to `FileReader.readAsArrayBuffer`, and then to
 * `fetch` on an object URL for the rare Blob that has neither.
 */
/**
 * Read a Blob without `Blob.arrayBuffer()`.
 *
 * Kept as its own function, taking the reader constructor as a parameter, so the
 * React Native code path can be tested in an environment that has no
 * `FileReader` global at all. Returns null when the read fails.
 */
async function blobToBytesWithoutArrayBuffer(
  blob: Blob,
  Reader: typeof FileReader | undefined = typeof FileReader === 'function'
    ? FileReader
    : undefined,
): Promise<Uint8Array | null> {
  if (!Reader) return null
  return await new Promise<Uint8Array | null>(resolve => {
    const reader = new Reader()
    reader.onload = () => {
      const result = reader.result
      resolve(result instanceof ArrayBuffer ? new Uint8Array(result) : null)
    }
    reader.onerror = () => resolve(null)
    reader.onabort = () => resolve(null)
    reader.readAsArrayBuffer(blob)
  })
}

async function blobToBytes(blob: Blob): Promise<Uint8Array | null> {
  if (typeof blob.arrayBuffer === 'function') {
    try {
      return new Uint8Array(await blob.arrayBuffer())
    } catch {
      // Some polyfills expose the method but reject on it; use the fallback.
    }
  }
  return await blobToBytesWithoutArrayBuffer(blob)
}

/** Exposed for tests: the no-`arrayBuffer()` read path. */
export {blobToBytesWithoutArrayBuffer}

/** Drain a ReadableStream<Uint8Array> to a single buffer. */
async function streamToBytes(
  stream: ReadableStream<Uint8Array>,
): Promise<Uint8Array | null> {
  try {
    const reader = stream.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const {done, value} = await reader.read()
      if (done) break
      if (value) {
        chunks.push(value)
        total += value.byteLength
        if (total > MAX_BLOB_BYTES) {
          await reader.cancel()
          return null
        }
      }
    }
    const out = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      out.set(chunk, offset)
      offset += chunk.byteLength
    }
    return out
  } catch {
    return null
  }
}

/**
 * Convert a request body to bytes, or explain why it cannot be.
 *
 * Never throws: callers turn the failure into a 400 so an unusable upload
 * stays an upload error instead of escaping as an unhandled rejection.
 */
export async function toArrayBuffer(body: unknown): Promise<BlobBodyResult> {
  if (body == null) {
    return invalid('Blob body required: the request had no body')
  }

  if (typeof body === 'string') {
    if (body.length === 0) {
      return invalid('Blob body required: the request body was empty')
    }
    const bytes = new TextEncoder().encode(body)
    return checkSize(bytes)
  }

  // Checked before ArrayBuffer.isView for clarity, and before the Blob branch
  // because a Uint8Array is not blob-like either way.
  if (ArrayBuffer.isView(body)) {
    return checkSize(bytesOfView(body))
  }

  if (body instanceof ArrayBuffer || tagOf(body) === 'ArrayBuffer') {
    const bytes = new Uint8Array(body as ArrayBuffer)
    return checkSize(bytes)
  }

  if (tagOf(body) === 'SharedArrayBuffer') {
    const bytes = new Uint8Array(body as ArrayBufferLike as ArrayBuffer)
    return checkSize(bytes)
  }

  if (isBlobLike(body)) {
    const bytes = await blobToBytes(body)
    if (!bytes) {
      return invalid(
        'Blob body could not be read: this platform cannot decode the attached file',
      )
    }
    return checkSize(bytes)
  }

  if (isStreamLike(body)) {
    const bytes = await streamToBytes(body)
    if (!bytes) {
      return invalid(
        'Blob body could not be read: the stream failed or was too large',
      )
    }
    return checkSize(bytes)
  }

  return invalid(
    `Blob body required: unsupported body of type ${tagOf(body) || typeof body}`,
  )
}

function checkSize(bytes: Uint8Array): BlobBodyResult {
  if (bytes.byteLength === 0) {
    return invalid('Blob body required: the request body was empty')
  }
  if (bytes.byteLength > MAX_BLOB_BYTES) {
    return invalid(
      `Blob is too large: ${bytes.byteLength} bytes exceeds the ${MAX_BLOB_BYTES} byte limit`,
    )
  }
  return {ok: true, bytes}
}

/** Content types too vague to describe an image. */
const GENERIC_TYPES = new Set([
  '',
  'application/octet-stream',
  'binary/octet-stream',
  'application/unknown',
  '*/*',
])

/**
 * The declared content type, or a sniffed one when the header is missing or
 * generic. A wrong `Content-Type` on a blob is not cosmetic: the engine rebuilds
 * the image as a `data:` URL from it.
 */
export function resolveContentType(
  declared: string | null | undefined,
  bytes: Uint8Array,
): string {
  const type = (declared ?? '').split(';')[0].trim().toLowerCase()
  if (!GENERIC_TYPES.has(type)) {
    return type
  }
  return sniffImageType(bytes) ?? 'application/octet-stream'
}

/**
 * Identify a JPEG, PNG, WebP or GIF from its magic bytes. Returns null when the
 * header does not match a format this app embeds.
 */
export function sniffImageType(bytes: Uint8Array): string | null {
  const b = bytes
  // JPEG: FF D8 FF
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return 'image/jpeg'
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    b[0] === 0x89 &&
    b[1] === 0x50 &&
    b[2] === 0x4e &&
    b[3] === 0x47 &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  ) {
    return 'image/png'
  }
  // WebP: "RIFF" .... "WEBP"
  if (
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  ) {
    return 'image/webp'
  }
  // GIF87a / GIF89a
  if (
    b[0] === 0x47 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x38 &&
    (b[4] === 0x37 || b[4] === 0x39) &&
    b[5] === 0x61
  ) {
    return 'image/gif'
  }
  return null
}
