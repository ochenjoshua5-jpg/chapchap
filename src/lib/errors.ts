/**
 * Errors that describe a limitation of the ChapChap backend rather than a bug
 * in the UI.
 *
 * The ChapChap engine only implements a subset of the XRPC surface (see
 * `src/chapchap-engine/ChapChapSession.ts`). Lists, feed generators, starter
 * packs and chat have no Supabase tables yet, so each of those features is
 * expected to fail cleanly until it is built. Anything that unwraps a response
 * shape should raise `UnsupportedFeatureError` instead of letting a
 * `TypeError` ("cannot read properties of undefined") tear down the React tree
 * and replace the whole app with the crash screen.
 */
export class UnsupportedFeatureError extends Error {
  /** Human-readable feature name, e.g. `"feed generator"`. */
  readonly feature: string
  /** The XRPC method that is not served by the engine, when known. */
  readonly nsid?: string

  constructor(
    feature: string,
    options?: {nsid?: string; message?: string; cause?: unknown},
  ) {
    super(
      options?.message ??
        `ChapChap does not support ${feature} yet: the backend has no data source for it.`,
    )
    this.name = 'UnsupportedFeatureError'
    this.feature = feature
    this.nsid = options?.nsid
    if (options?.cause !== undefined) {
      // Keep the original failure reachable for logging without changing the
      // public shape of the error.
      ;(this as {cause?: unknown}).cause = options.cause
    }
  }
}

export function isUnsupportedFeatureError(
  error: unknown,
): error is UnsupportedFeatureError {
  return (
    error instanceof UnsupportedFeatureError ||
    (typeof error === 'object' &&
      error !== null &&
      (error as {name?: string}).name === 'UnsupportedFeatureError')
  )
}
