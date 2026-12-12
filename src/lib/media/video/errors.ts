export class VideoTooLargeError extends Error {
  constructor() {
    super('Videos cannot be larger than 300 MB')
    this.name = 'VideoTooLargeError'
  }
}

export class UploadLimitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UploadLimitError'
  }
}

/**
 * A failure reported by the video upload path. Video uploads are a deferred
 * surface on this backend (there is no video service), so nothing constructs
 * this at runtime today; it is kept because the composer's error mapper
 * distinguishes it from network failures.
 */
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
