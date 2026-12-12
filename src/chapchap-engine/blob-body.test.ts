import {
  MAX_BLOB_BYTES,
  blobToBytesWithoutArrayBuffer,
  resolveContentType,
  sniffImageType,
  toArrayBuffer,
} from './blob-body'

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46])
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2,
])
const WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
])
const GIF = new Uint8Array([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 2, 3, 4, 5, 6,
])

async function bytesOf(body: unknown): Promise<Uint8Array | null> {
  const result = await toArrayBuffer(body)
  return result.ok ? result.bytes : null
}

describe('toArrayBuffer', () => {
  it('accepts an ArrayBuffer', async () => {
    expect(await bytesOf(JPEG.buffer.slice(0))).toEqual(JPEG)
  })

  it("copies only a view's own bytes, honouring byteOffset and byteLength", async () => {
    // The old implementation took `view.buffer` wholesale, so a subarray
    // uploaded the wrong region of the backing store.
    const backing = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])
    const view = backing.subarray(2, 5)
    expect(await bytesOf(view)).toEqual(new Uint8Array([3, 4, 5]))
  })

  it('accepts any ArrayBufferView, not just Uint8Array', async () => {
    const int16 = new Uint16Array([0x0102])
    const bytes = await bytesOf(int16)
    expect(bytes).not.toBeNull()
    expect(bytes!.byteLength).toBe(2)
    // Same bytes as the raw buffer, in platform byte order.
    expect(Array.from(bytes!)).toEqual(Array.from(new Uint8Array(int16.buffer)))
  })

  it('accepts a DataView', async () => {
    const backing = new Uint8Array([9, 8, 7, 6])
    const view = new DataView(backing.buffer, 1, 2)
    expect(await bytesOf(view)).toEqual(new Uint8Array([8, 7]))
  })

  it('reads a Blob via arrayBuffer()', async () => {
    const blob = new Blob([JPEG], {type: 'image/jpeg'})
    expect(await bytesOf(blob)).toEqual(JPEG)
  })

  it('reads a Blob through FileReader when arrayBuffer() is missing', async () => {
    /*
     * React Native's Blob historically has no arrayBuffer(), so this is the
     * shape that reached the engine. Jest's environment has no FileReader
     * global, so the reader is injected rather than mocked onto the window.
     */
    const blob = new Blob([PNG], {type: 'image/png'})
    const read = jest.fn((target: Blob) => target.arrayBuffer())
    class FakeFileReader {
      result: ArrayBuffer | null = null
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      onabort: (() => void) | null = null
      readAsArrayBuffer(target: Blob) {
        void read(target).then(buffer => {
          this.result = buffer
          this.onload?.()
        })
      }
    }

    const bytes = await blobToBytesWithoutArrayBuffer(
      blob,
      FakeFileReader as unknown as typeof FileReader,
    )
    expect(bytes).toEqual(PNG)
    expect(read).toHaveBeenCalledWith(blob)
  })

  it('reports a failed FileReader read as unreadable, not a throw', async () => {
    class FailingReader {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      onabort: (() => void) | null = null
      readAsArrayBuffer() {
        this.onerror?.()
      }
    }
    const bytes = await blobToBytesWithoutArrayBuffer(
      new Blob([PNG]),
      FailingReader as unknown as typeof FileReader,
    )
    expect(bytes).toBeNull()
  })

  it('refuses a Blob when the platform can neither read nor decode it', async () => {
    const blob = new Blob([PNG], {type: 'image/png'})
    Object.defineProperty(blob, 'arrayBuffer', {value: undefined})
    const result = await toArrayBuffer(blob)
    // This environment has no FileReader; a real device does.
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.message).toContain('could not be read')
    }
  })

  it('reads a ReadableStream to completion', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(JPEG.subarray(0, 3))
        controller.enqueue(JPEG.subarray(3))
        controller.close()
      },
    })
    expect(await bytesOf(stream)).toEqual(JPEG)
  })

  it('accepts a string body', async () => {
    expect(await bytesOf('hello')).toEqual(new TextEncoder().encode('hello'))
  })

  it('rejects a missing or empty body with a clear InvalidRequest', async () => {
    for (const body of [
      undefined,
      null,
      '',
      new Uint8Array(0),
      new ArrayBuffer(0),
    ]) {
      const result = await toArrayBuffer(body)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error.error).toBe('InvalidRequest')
        expect(result.error.message).toContain('Blob body required')
      }
    }
  })

  it('rejects an unsupported body type', async () => {
    const result = await toArrayBuffer({nope: true})
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.error).toBe('InvalidRequest')
      expect(result.error.message).toContain('unsupported body')
    }
  })

  it('rejects an oversized body instead of crashing', async () => {
    const huge = new Uint8Array(MAX_BLOB_BYTES + 1)
    const result = await toArrayBuffer(huge)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.message).toContain('too large')
    }
  })

  it('accepts a body exactly at the limit', async () => {
    const atLimit = new Uint8Array(MAX_BLOB_BYTES)
    const result = await toArrayBuffer(atLimit)
    expect(result.ok).toBe(true)
  })
})

describe('resolveContentType', () => {
  it('keeps a specific declared type', () => {
    expect(resolveContentType('image/jpeg', PNG)).toBe('image/jpeg')
    expect(resolveContentType('image/png; charset=binary', PNG)).toBe(
      'image/png',
    )
  })

  it('sniffs the type when the header is missing or generic', () => {
    expect(resolveContentType(undefined, JPEG)).toBe('image/jpeg')
    expect(resolveContentType(null, PNG)).toBe('image/png')
    expect(resolveContentType('application/octet-stream', WEBP)).toBe(
      'image/webp',
    )
    expect(resolveContentType('*/*', GIF)).toBe('image/gif')
  })

  it('falls back to octet-stream for unknown bytes', () => {
    expect(resolveContentType(undefined, new Uint8Array([1, 2, 3]))).toBe(
      'application/octet-stream',
    )
  })
})

describe('sniffImageType', () => {
  it.each([
    ['jpeg', JPEG, 'image/jpeg'],
    ['png', PNG, 'image/png'],
    ['webp', WEBP, 'image/webp'],
    ['gif', GIF, 'image/gif'],
  ])('identifies %s', (_name, bytes, expected) => {
    expect(sniffImageType(bytes as Uint8Array)).toBe(expected)
  })

  it('returns null for a non-image', () => {
    expect(sniffImageType(new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBeNull()
  })
})
