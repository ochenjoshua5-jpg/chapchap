/**
 * A dev-only record of every XRPC the session served, plus the harness that
 * audits it.
 *
 * Why it exists: a screen could fire an endpoint the engine never implemented,
 * get a 501 back, and the only trace was a toast or an invisible fetch failure.
 * Reading the source does not tell you which calls a real screen actually makes,
 * so the audit runs the screens and looks at what came back.
 *
 * Recording is off unless `EXPO_PUBLIC_CHAPCHAP_XRPC_LOG` is `'1'` or the build
 * is a dev build, and the buffer is bounded so a stray long-running session
 * cannot grow it without limit.
 */

export type XrpcCall = {
  nsid: string
  status: number
  /** Lexicon error code, when the response carried one. */
  error?: string
  /** `true` when the call fell through to the unimplemented branch. */
  unimplemented?: boolean
}

const MAX_ENTRIES = 500

const entries: XrpcCall[] = []

/**
 * Whether to keep a log at all.
 *
 * `__DEV__` is not available in the engine's test environment, and reading
 * `process.env` at module scope would freeze a value that a test wants to set
 * per case, so it is a function.
 */
function shouldLog(): boolean {
  if (process.env.EXPO_PUBLIC_CHAPCHAP_XRPC_LOG === '1') return true
  return process.env.NODE_ENV !== 'production'
}

/** Record one served request. Called by `ChapChapSession.fetchHandler`. */
export function recordXrpcCall(call: XrpcCall): void {
  if (!shouldLog()) return
  entries.push(call)
  if (entries.length > MAX_ENTRIES)
    entries.splice(0, entries.length - MAX_ENTRIES)
}

/** Every recorded call, in order. */
export function getXrpcCalls(): readonly XrpcCall[] {
  return entries
}

/** Clear the buffer. Tests call this before driving a screen. */
export function resetXrpcCalls(): void {
  entries.length = 0
}

/**
 * The calls that a real screen must never make: a non-2xx answer, or a fall
 * through to the 501 branch.
 *
 * `app.bsky.ageassurance.*` is exempt: the startup config probe is answered
 * locally when age assurance is off, and it is allowed to be absent.
 */
export function failingXrpcCalls(
  calls: readonly XrpcCall[] = entries,
): XrpcCall[] {
  return calls.filter(
    call =>
      (call.status < 200 || call.status >= 300 || call.unimplemented) &&
      !call.nsid.startsWith('app.bsky.ageassurance.'),
  )
}

/** A deduplicated summary, for a test failure message or a log line. */
export function summarizeXrpcCalls(calls: readonly XrpcCall[]): string {
  const byNsid = new Map<string, XrpcCall[]>()
  for (const call of calls) {
    const list = byNsid.get(call.nsid) ?? []
    list.push(call)
    byNsid.set(call.nsid, list)
  }
  return Array.from(byNsid.entries())
    .map(([nsid, list]) => {
      const first = list[0]
      const suffix = first.error ? ` [${first.error}]` : ''
      const count = list.length > 1 ? ` x${list.length}` : ''
      return `  ${first.status} ${nsid}${suffix}${count}`
    })
    .join('\n')
}
