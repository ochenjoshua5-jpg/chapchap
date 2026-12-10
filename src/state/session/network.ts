import {emitNetworkConfirmed, emitNetworkLost} from '#/state/events'

/*
 * Captured once at module load so the wrapper below is immune to later
 * monkey-patching of globalThis.fetch.
 */
const realFetch = globalThis.fetch

// Covers Bluesky-owned app, social, network, CDN and API hosts, including
// subdomains (for example public.api.bsky.app and media.bsky.network).
const BLOCKED_HOST = /(^|\.)bsky\.(?:app|social|network)$/i
// atproto.com and plc.atproto.com are infrastructure domains, not user media.
const BLOCKED_ATPROTO_HOST = /(^|\.)atproto\.com$/i

/** Fail closed if any legacy service URL reaches the session transport. */
export function assertAllowedBackendUrl(input: RequestInfo | URL): void {
  const raw =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    // Relative/file URLs are used for local media and never identify an API host.
    return
  }
  if (
    BLOCKED_HOST.test(url.hostname) ||
    BLOCKED_ATPROTO_HOST.test(url.hostname)
  ) {
    throw new Error(`Blocked retired backend request to ${url.hostname}`)
  }
}

/** Configured hosts for authenticated session/XRPC/backend traffic. */
export function getAllowedBackendHosts(): Set<string> {
  const hosts = new Set(['chapchap.app'])
  const configured = process.env.EXPO_PUBLIC_SUPABASE_URL
  if (configured) {
    try {
      hosts.add(new URL(configured).hostname.toLowerCase())
    } catch {
      // Invalid configuration fails closed before clients issue requests.
    }
  }
  return hosts
}

/** Reject non-ChapChap hosts on authenticated session/backend transports. */
export function assertAllowedSessionBackendUrl(input: RequestInfo | URL): void {
  assertAllowedBackendUrl(input)
  const raw =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return
  }
  if (!getAllowedBackendHosts().has(url.hostname.toLowerCase())) {
    throw new Error(`Blocked non-ChapChap backend request to ${url.hostname}`)
  }
}

/**
 * Fetch wrapper that reports network reachability to the app-wide event bus.
 * Legacy Bluesky and atproto service hosts are rejected before network I/O.
 */
const guardedFetch: typeof fetch = (input, init) => {
  assertAllowedBackendUrl(input)
  return realFetch(input, init)
}

// Keep direct fetch consumers (link preview, media helpers, etc.) under the same
// host policy. The session-aware wrapper below still reports reachability.
if (process.env.NODE_ENV !== 'test' && globalThis.fetch === realFetch) {
  globalThis.fetch = guardedFetch
}

export const networkAwareFetch: typeof fetch = async (...args) => {
  assertAllowedSessionBackendUrl(args[0])
  try {
    const res = await realFetch(...args)
    emitNetworkConfirmed()
    return res
  } catch (e) {
    emitNetworkLost()
    throw e
  }
}
