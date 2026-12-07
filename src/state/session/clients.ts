import {type Agent, type Client} from '@atproto/lex'

import {createLexClient} from '#/lib/lexClient'
import {createAuthRouter} from '#/chapchap-engine/auth'
import {networkAwareFetch} from './network'
import type {EngineSession} from './session-core'

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY

/**
 * Build the signed-in appview {@link Client}.
 *
 * All session traffic flows to the Supabase-backed ChapChap engine.
 *
 * No `fetch` option: a client built over a session uses that session's own
 * fetch, which is `networkAwareFetch` wrapped in the disposal kill switch.
 */
export function buildAppviewClient(agent: Agent): Client {
  return createLexClient(agent, {
    service: undefined,
    includeDeviceSessionHeaders: true,
  })
}

/**
 * Build the authenticated write client over the ChapChap session.
 */
export function buildPdsClient(agent: Agent): Client {
  return createLexClient(agent, {appLabelers: null})
}

/** Chat is currently unavailable; callers use the Supabase-backed session and
 * the UI entry points are hidden until a ChapChap chat API exists. */
export function buildChatClient(agent: Agent): Client {
  return createLexClient(agent, {includeDeviceSessionHeaders: true})
}

/** Thrown when a write/auth-only client is used with no active session. */
export class NotAuthenticatedError extends Error {
  constructor(op = 'this operation') {
    super(`Not authenticated: ${op} requires an active session`)
    this.name = 'NotAuthenticatedError'
  }
}

let unauthedClient: Client | undefined

/**
 * A {@link Client} that throws {@link NotAuthenticatedError} on any request,
 * before any network I/O. It is the logged-out value of the write/auth-only
 * hooks (`usePdsClient`/`useChatClient`) so an unauthenticated call fails
 * immediately and legibly instead of silently hitting public infrastructure,
 * which would answer with an opaque 4xx.
 *
 * A single module-level instance, so its identity is stable across renders -
 * safe to use in React Query keys and as a hook return value.
 */
export function getUnauthenticatedThrowingClient(): Client {
  return (unauthedClient ??= createLexClient({
    did: undefined,
    fetchHandler: () => {
      throw new NotAuthenticatedError()
    },
  }))
}

let chapchapPublicClient: Client | undefined

/** Stateless agent that routes public (pre-auth) XRPC at the ChapChap engine. */
function createChapChapPublicAgent(): Agent {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error('EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY are required')
  }
  const auth = createAuthRouter({
    url: SUPABASE_URL,
    anonKey: SUPABASE_ANON_KEY,
    fetch: networkAwareFetch,
  })
  return {
    get did() {
      return undefined
    },
    fetchHandler: (path, init) => auth(path, init),
  }
}

/**
 * The unauthenticated {@link Client} for public reads, pointed at the public
 * appview implemented by the ChapChap engine over Supabase.
 *
 * A single module-level instance: there is no session to scope it to, so it
 * lives for the lifetime of the process, and its identity is therefore stable
 * enough for a React Query key. Requests go through {@link networkAwareFetch} so
 * public reads feed the app's reachability signal like authenticated ones do.
 *
 * Like the session appview client, it carries the class-wide
 * `Client.appLabelers`, so a logged-out read gets the same `;redact` moderation
 * authorities an authenticated one does. That makes `configureModerationForGuest`
 * load-bearing rather than test-only - it is what populates the static before
 * this client's first request, and `createPublicSessionBundle` runs it while
 * building the bundle.
 */
export function getPublicAppviewClient(): Client {
  return (
    chapchapPublicClient ??
    (chapchapPublicClient = createLexClient(
      createChapChapPublicAgent(),
      {includeDeviceSessionHeaders: true},
    ))
  )
}
