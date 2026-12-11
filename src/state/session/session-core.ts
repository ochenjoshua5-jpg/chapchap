import {type Client} from '@atproto/lex'
import {
  type PasswordSessionOptions,
  type SessionData,
} from '@atproto/lex-password-session'
import {type DidString} from '@atproto/syntax'

import {assertSupabaseConfig} from '#/lib/supabaseConfig'
import {logger} from '#/logger'
import {prefetchAgeAssuranceServerData} from '#/ageAssurance/data'
import {features} from '#/analytics'
import {ChapChapSession} from '#/chapchap-engine/ChapChapSession'
import {isUserFacingError} from '#/chapchap-engine/http'
import {
  buildAppviewClient,
  buildChatClient,
  buildPdsClient,
  getPublicAppviewClient,
  getUnauthenticatedThrowingClient,
} from './clients'
import {addSessionErrorLog} from './logging'
import {
  configureModerationForAccount,
  configureModerationForGuest,
} from './moderation'
import {networkAwareFetch} from './network'
import {
  isSessionExpired,
  sessionAccountToSessionData,
  sessionDataToSessionAccount,
} from './session-data'
import {type AtpSessionEvent, type SessionAccount} from './types'

export {networkAwareFetch} from './network'
export {
  isSignupQueued,
  sessionAccountToSessionData,
  sessionDataToSessionAccount,
} from './session-data'
export type {AtpSessionEvent} from './types'

/**
 * Minimal surface shared by `PasswordSession` (Bluesky stack) and
 * `ChapChapSession` (Supabase engine stack) that the bundle layer touches:
 * `did`, `destroyed`, `session`, `refresh` and `fetchHandler`. Keeping the
 * bundle functions typed to this interface lets either backend be plugged in
 * behind `Supabase backend` without changing screens or components.
 */
export interface EngineSession {
  did: DidString
  destroyed: boolean
  session: SessionData
  refresh(): Promise<SessionData>
  fetchHandler(path: string, init?: RequestInit): Promise<Response>
  /** Local disposal without revoking the remote auth session. */
  dispose?(): void
}

/**
 * The service the bundle authenticated against.
 *
 * `PasswordSession`'s getters throw once the session is destroyed, so the read
 * is guarded and falls back to the public service.
 */
function deriveServiceUrl(_session: EngineSession | null): URL {
  // Also throws `MissingConfigError` on a build without the Supabase values.
  return new URL(assertSupabaseConfig().url)
}

/** The three clients over one session, the bundle's sole auth core. */
export type SessionBundle = {
  session: EngineSession
  appviewClient: Client
  pdsClient: Client
  chatClient: Client
  readonly service: URL
}

/**
 * `PasswordSession` exposes no local (logout-free) destroy, so disposal is
 * implemented by disabling its injected fetch and hooks. Keep that lifecycle
 * state private and tied to bundle identity.
 */
const bundleKillSwitches = new WeakMap<SessionBundle, () => void>()

/**
 * Register the lifecycle closure used by {@link disposeBundle}.
 *
 * Killing the hooks is the whole of disposal now: the clients hold no state of
 * their own, and every request they make goes through the session's injected
 * fetch, which the kill switch disables.
 */
export function registerBundleKillSwitch(
  bundle: SessionBundle,
  kill: () => void,
) {
  bundleKillSwitches.set(bundle, kill)
}

/** Build all authenticated clients over the Supabase-backed session. */
export function buildBundle(session: EngineSession): SessionBundle {
  return {
    session,
    appviewClient: buildAppviewClient(session),
    pdsClient: buildPdsClient(session),
    chatClient: buildChatClient(session),
    get service() {
      return deriveServiceUrl(session)
    },
  }
}

/**
 * PasswordSession delivers `sessionData` before updating its live getter. The
 * provider uses that payload for rotated tokens and expiry rescue.
 */
export type OnSessionChange = (
  bundle: SessionBundle,
  did: string,
  event: AtpSessionEvent,
  sessionData?: SessionData,
) => void

/**
 * Hooks stay inert during initial session preparation. `kill()` disarms them
 * and disables the injected fetch so a disposed session cannot refresh or
 * dispatch.
 */
export function makeSessionHooks({
  onSessionChange,
  getBundle,
  getDid,
}: {
  onSessionChange: OnSessionChange
  /** Deferred: hooks are created before the bundle exists. */
  getBundle: () => SessionBundle
  /** Deferred: hooks are created before the bundle exists. */
  getDid: () => string
}) {
  let armed = false
  let killed = false
  const dispatch = (event: AtpSessionEvent, sessionData?: SessionData) => {
    if (!armed) {
      return
    }
    /*
     * A hook must never throw. PasswordSession awaits its hooks inside the
     * assignment to its internal session promise, so a synchronous throw here
     * leaves that promise permanently rejected: every later request fails, and
     * because the session is never marked destroyed, disposeBundle cannot even
     * see that the bundle is dead. The dispatch path reaches reducer side
     * effects and event emitters, so treat it as capable of throwing.
     */
    try {
      const did = getDid()
      onSessionChange(getBundle(), did, event, sessionData)
      if (event !== 'update') {
        addSessionErrorLog(did, event)
      }
    } catch (e) {
      logger.error(e instanceof Error ? e : String(e), {
        message: `session: onSessionChange threw for a '${event}' event`,
      })
    }
  }
  const hooks: PasswordSessionOptions = {
    fetch: (input, init) => {
      if (killed) {
        throw new Error('session disposed')
      }
      return networkAwareFetch(input, init)
    },
    onUpdated(data) {
      dispatch('update', data)
    },
    onDeleted(data) {
      dispatch('expired', data)
    },
    onUpdateFailure() {
      dispatch('network-error')
    },
  }
  return Object.assign(hooks, {
    arm() {
      armed = true
    },
    kill() {
      killed = true
      armed = false
    },
  })
}

/** The clients exposed while logged out. */
export type PublicSessionBundle = {
  session: null
  appviewClient: Client
  pdsClient: Client
  chatClient: Client
  readonly service: URL
}

/**
 * Build the logged-out bundle.
 *
 * `configureModerationForGuest` is what populates the global
 * `Client.appLabelers` that {@link getPublicAppviewClient} reads for its labeler
 * header, so it must run before the public client's first request. There is no
 * agent stamping that header any more, which makes this call load-bearing rather
 * than test-only: without it a logged-out read would carry no moderation
 * authorities at all.
 *
 * The write surfaces get the throwing client rather than a public one, so an
 * unauthenticated write fails legibly instead of 4xx-ing against public
 * infrastructure.
 */
export function createPublicSessionBundle(): PublicSessionBundle {
  configureModerationForGuest()
  // Throws `MissingConfigError` when the bundle was built without the Supabase
  // values, rather than an opaque `Invalid URL` from `new URL('')`.
  const {url} = assertSupabaseConfig()
  return {
    session: null,
    appviewClient: getPublicAppviewClient(),
    pdsClient: getUnauthenticatedThrowingClient(),
    chatClient: getUnauthenticatedThrowingClient(),
    service: new URL(url),
  }
}

/**
 * Run the prepare tail shared by the asynchronous factories.
 *
 * Preparation does real network work, so it can both reject and - when a
 * request gets a 401 and the session's own refresh then fails definitively -
 * destroy the session underneath us.
 *
 * A session destroyed during preparation is fatal rather than recoverable. The
 * hooks are still disarmed at that point, so the session's `expired` event was
 * swallowed and nothing will ever tell the reducer to log the account out;
 * returning the bundle anyway would leave the app looking signed in over a
 * session that can only make unauthenticated requests. Failing instead matches
 * what `CredentialSession.resumeSession` did on a revoked token, and every
 * caller already handles a rejected factory. Checking `destroyed` first also
 * keeps `PasswordSession`'s `Logged out` getter throw from escaping as the
 * opaque rejection a caller would surface, so `snapshot` only ever runs against
 * a live session.
 *
 * Both failure modes dispose: the bundle is fully built by this point, and a
 * still-live session left behind would keep its refresh and dispatch paths
 * alive with nothing tracking it. (Disposal is a no-op for the destroyed case,
 * where the session already refuses to refresh - but the two paths are
 * indistinguishable to the caller, so both go through it.)
 */
export async function finishPreparation<T>(
  bundle: SessionBundle,
  preparation: Promise<unknown>,
  snapshot: () => T,
): Promise<T> {
  try {
    await preparation
    if (bundle.session.destroyed) {
      throw new Error('Session was revoked while it was being prepared')
    }
    return snapshot()
  } catch (e) {
    disposeBundle(bundle)
    throw e
  }
}

/**
 * Observe an optional integration without making it part of authentication or
 * session preparation. Its result is intentionally ignored; the UI can use
 * cached/default data while the integration runs in the background.
 */
export function observeOptionalSessionTask(
  name: string,
  start: () => unknown,
): Promise<unknown> {
  const reportFailure = (error: unknown) => {
    logger.warn(`session: optional ${name} failed`, {
      safeMessage: error instanceof Error ? error.message : String(error),
    })
  }

  try {
    const task = Promise.resolve(start())
    void task.catch(reportFailure)
    return task
  } catch (error) {
    reportFailure(error)
    return Promise.resolve()
  }
}

/**
 * Where a sign-in attempt got to. Every stage of the login and guest login
 * flows is tagged, so a stack trace in the log says which step failed instead
 * of just "undefined is not a function".
 */
export type LoginStage = 'router' | 'bundle' | 'moderation' | 'prepare'

/** What a student sees when a stage fails for a reason we did not plan for. */
export const LOGIN_FAILED_MESSAGE =
  'We could not finish signing you in. Check your connection and try again.'

/** Marks errors that already carry a `[login:<stage>]` prefix. */
const STAGED = 'staged'
type StagedError = Error & {[STAGED]?: true}

function isStaged(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as Record<string, unknown>)[STAGED] === true
  )
}

/**
 * Run one stage of a sign-in.
 *
 * - Errors whose message is already written for a student (wrong password,
 *   unconfirmed email, no connection, a refused access code) pass through
 *   untouched: they are the answer, not a bug.
 * - Anything else is an internal failure. Its message and stack go to the
 *   logger - never a password, token or access code, which are not part of any
 *   message - and the caller gets a `[login:<stage>]` message in development or
 *   a plain sentence in production.
 */
async function runStage<T>(
  stage: LoginStage,
  run: () => T | Promise<T>,
): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (isUserFacingError(error) || isStaged(error)) throw error
    logger.error('Sign-in stage failed', {
      stage,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    })
    const detail =
      error instanceof Error ? error.message : String(error) || 'unknown error'
    const wrapped: StagedError = new Error(
      __DEV__ ? `[login:${stage}] ${detail}` : LOGIN_FAILED_MESSAGE,
    )
    wrapped[STAGED] = true
    throw wrapped
  }
}

/**
 * Resume a stored account into a {@link SessionBundle}. Expired sessions take a
 * network resume; still-valid stored tokens take a synchronous no-network fast
 * path. Hooks are armed only after the prepare tail resolves.
 */
export async function createSessionBundleAndResume(
  storedAccount: SessionAccount,
  onSessionChange: OnSessionChange,
): Promise<{account: SessionAccount; bundle: SessionBundle}> {
  let bundle!: SessionBundle
  const hooks = makeSessionHooks({
    onSessionChange,
    getBundle: () => bundle,
    getDid: () => storedAccount.did,
  })

  let session: EngineSession
  const sessionData = sessionAccountToSessionData(storedAccount)
  if (isSessionExpired(storedAccount)) {
    session = await ChapChapSession.resume(sessionData, hooks)
  } else {
    // Sync fast path: trust the stored tokens, no network.
    session = new ChapChapSession(sessionData, hooks)
  }
  bundle = buildBundle(session)
  registerBundleKillSwitch(bundle, () => {
    hooks.kill()
    session.dispose?.()
  })
  // The returned account is captured again after asynchronous preparation.
  const earlyAccount =
    sessionDataToSessionAccount(
      session.session,
      session.session.service,
      storedAccount.pdsUrl,
    ) ?? storedAccount

  configureModerationForAccount(bundle, earlyAccount)

  const account = await finishPreparation(
    bundle,
    Promise.resolve(),
    () =>
      sessionDataToSessionAccount(
        session.session,
        session.session.service,
        storedAccount.pdsUrl,
      ) ?? storedAccount,
  )
  hooks.arm()
  void observeOptionalSessionTask('GrowthBook refresh', () =>
    features.refresh({strategy: 'prefer-low-latency'}),
  )
  void observeOptionalSessionTask('age-assurance prefetch', () =>
    prefetchAgeAssuranceServerData({
      appviewClient: bundle.appviewClient,
      accountClient: bundle.pdsClient,
    }),
  )
  return {account, bundle}
}

/**
 * Log in with credentials and build a {@link SessionBundle}.
 */
export async function createSessionBundleAndLogin(
  {
    service,
    identifier,
    password,
    authFactorToken,
  }: {
    service: string
    identifier: string
    password: string
    authFactorToken?: string
  },
  onSessionChange: OnSessionChange,
): Promise<{account: SessionAccount; bundle: SessionBundle}> {
  let bundle!: SessionBundle
  let accountDid = ''
  const hooks = makeSessionHooks({
    onSessionChange,
    getBundle: () => bundle,
    getDid: () => accountDid,
  })

  let session: EngineSession
  // 1. The credential check itself (auth router -> Supabase).
  session = await runStage('router', () =>
    ChapChapSession.login(
      {service, identifier, password, authFactorToken},
      hooks,
    ),
  )

  // 2. Wrap it in the clients everything else talks through.
  bundle = await runStage('bundle', () => buildBundle(session))
  registerBundleKillSwitch(bundle, () => {
    hooks.kill()
    session.dispose?.()
  })
  // Seed the hook's did before it is armed.
  const earlyAccount = sessionDataToSessionAccountOrThrow(session)
  accountDid = earlyAccount.did

  // 3. Everything the signed-in app expects to be ready before it renders.
  await runStage('moderation', () =>
    configureModerationForAccount(bundle, earlyAccount),
  )
  // Optional integrations must not gate sign-in; hooks stay disarmed only for
  // the synchronous snapshot/kill-switch check.
  const account = await runStage('prepare', () =>
    finishPreparation(bundle, Promise.resolve(), () =>
      sessionDataToSessionAccountOrThrow(session),
    ),
  )
  hooks.arm()
  void observeOptionalSessionTask('GrowthBook refresh', () =>
    features.refresh({strategy: 'prefer-fresh-gates'}),
  )
  void observeOptionalSessionTask('age-assurance prefetch', () =>
    prefetchAgeAssuranceServerData({
      appviewClient: bundle.appviewClient,
      accountClient: bundle.pdsClient,
    }),
  )
  return {account, bundle}
}

/**
 * Start a read-only guest session and build a {@link SessionBundle}.
 *
 * Guests are anonymous Supabase users with no profile, so the age-assurance
 * prefetch that every prepared session runs is skipped: it is keyed by profile
 * and would only fail. GrowthBook refresh is optional and never gates sign-in.
 */
export async function createSessionBundleAndGuestLogin(
  {schoolId, code}: {schoolId: string; code: string},
  onSessionChange: OnSessionChange,
): Promise<{account: SessionAccount; bundle: SessionBundle}> {
  let bundle!: SessionBundle
  let accountDid = ''
  const hooks = makeSessionHooks({
    onSessionChange,
    getBundle: () => bundle,
    getDid: () => accountDid,
  })

  // The anonymous sign-in plus the access-code grant (auth router -> Supabase).
  const session = await runStage('router', () =>
    ChapChapSession.guestLogin({schoolId, code}, hooks),
  )

  bundle = await runStage('bundle', () => buildBundle(session))
  registerBundleKillSwitch(bundle, () => {
    hooks.kill()
    session.dispose?.()
  })
  // Seed the hook's did before it is armed.
  const earlyAccount = sessionDataToSessionAccountOrThrow(session)
  accountDid = earlyAccount.did

  await runStage('moderation', () =>
    configureModerationForAccount(bundle, earlyAccount),
  )
  const account = await runStage('prepare', () =>
    finishPreparation(bundle, Promise.resolve(), () =>
      sessionDataToSessionAccountOrThrow(session),
    ),
  )
  hooks.arm()
  void observeOptionalSessionTask('GrowthBook refresh', () =>
    features.refresh({strategy: 'prefer-fresh-gates'}),
  )
  return {account, bundle}
}

/**
 * Rebuild a bundle synchronously from stored tokens. The optional guard runs
 * after construction but before hooks are armed; rejected bundles are disposed.
 */
export function createSessionBundleFromStoredAccount(
  storedAccount: SessionAccount,
  onSessionChange: OnSessionChange,
  shouldActivate: (
    bundle: SessionBundle,
    account: SessionAccount,
  ) => boolean = () => true,
): {account: SessionAccount; bundle: SessionBundle} | undefined {
  let bundle!: SessionBundle
  const hooks = makeSessionHooks({
    onSessionChange,
    getBundle: () => bundle,
    getDid: () => storedAccount.did,
  })
  let session: EngineSession
  session = new ChapChapSession(
    sessionAccountToSessionData(storedAccount),
    hooks,
  )
  bundle = buildBundle(session)
  registerBundleKillSwitch(bundle, () => {
    hooks.kill()
    session.dispose?.()
  })
  configureModerationForAccount(bundle, storedAccount)

  const account = session.destroyed
    ? storedAccount
    : (sessionDataToSessionAccount(
        session.session,
        session.session.service,
        storedAccount.pdsUrl,
      ) ?? storedAccount)
  if (!shouldActivate(bundle, account)) {
    disposeBundle(bundle)
    return undefined
  }
  hooks.arm()
  return {account, bundle}
}

export function sessionDataToSessionAccountOrThrow(
  session: EngineSession,
): SessionAccount {
  const account = sessionDataToSessionAccount(
    session.session,
    session.session.service,
  )
  if (!account) {
    throw Error('Expected an active session')
  }
  return account
}

/**
 * Disable a replaced bundle without revoking its server session. PasswordSession
 * has no local destroy operation, so the registered lifecycle closure disables
 * its fetch and hooks instead.
 */
export function disposeBundle(bundle: SessionBundle | PublicSessionBundle) {
  const session = bundle.session
  if (!session || session.destroyed) {
    return
  }
  bundleKillSwitches.get(bundle)?.()
}
