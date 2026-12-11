import {type Agent, type Client} from '@atproto/lex'

import {createLexClient} from '#/lib/lexClient'
import {assertSupabaseConfig} from '#/lib/supabaseConfig'
import {createAuthRouter} from '#/chapchap-engine/auth'
import {jsonResponse} from '#/chapchap-engine/http'
import {
  AGE_ASSURANCE_ENABLED,
  NO_RESTRICTIONS_AGE_ASSURANCE_CONFIG,
} from '#/ageAssurance/const'
import {networkAwareFetch} from './network'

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

/** The user-facing text for anything that needs an account. */
export const SIGNED_OUT_MESSAGE = 'Sign in to continue'

/**
 * The response the logged-out client hands back, in-process and without a
 * request, for any XRPC that needs an account. A 401 keeps it a typed,
 * user-readable error (`AuthenticationRequired`) instead of the
 * `InternalServerError` wrapper lex puts around thrown errors - and it means a
 * signed-out screen never fires a request it cannot satisfy.
 */
function signedOutResponse(): Response {
  return jsonResponse(
    {error: 'AuthenticationRequired', message: SIGNED_OUT_MESSAGE},
    401,
  )
}

/**
 * The XRPC methods the logged-out client may call: the ones the auth router
 * implements, i.e. everything the signup / login / session bootstrap needs
 * before there is a token.
 */
const LOGGED_OUT_NSIDS: ReadonlySet<string> = new Set([
  'com.atproto.server.describeServer',
  'com.atproto.server.createAccount',
  'com.atproto.server.createSession',
  'com.atproto.server.refreshSession',
  'com.atproto.server.deleteSession',
  'com.atproto.server.getSession',
  'com.atproto.identity.resolveHandle',
])

function nsidFromPath(path: string): string | undefined {
  return path.match(/^\/xrpc\/([^?]+)/)?.[1]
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
  // Throws a MissingConfigError (not a bare Error) when the bundle was built
  // without the Supabase values, so the startup error screen can explain it.
  const {url, anonKey} = assertSupabaseConfig()
  const auth = createAuthRouter({
    url,
    anonKey,
    fetch: networkAwareFetch,
  })
  return {
    get did() {
      return undefined
    },
    /**
     * Only the auth/session methods reach the network. Everything else - a feed
     * read, a profile fetch, any data XRPC - is answered here, locally, with
     * "Sign in to continue". The ChapChap engine serves its data layer from a
     * session, so a logged-out read could only ever come back as a 501 ("This
     * operation is not implemented"), which used to render straight into the
     * feed pane.
     */
    fetchHandler: (path, init) => {
      const nsid = nsidFromPath(path)
      if (
        !AGE_ASSURANCE_ENABLED &&
        nsid === 'app.bsky.ageassurance.getConfig'
      ) {
        return Promise.resolve(
          jsonResponse(NO_RESTRICTIONS_AGE_ASSURANCE_CONFIG),
        )
      }
      if (!nsid || !LOGGED_OUT_NSIDS.has(nsid)) {
        return Promise.resolve(signedOutResponse())
      }
      return auth(path, init)
    },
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
    (chapchapPublicClient = createLexClient(createChapChapPublicAgent(), {
      includeDeviceSessionHeaders: true,
    }))
  )
}
