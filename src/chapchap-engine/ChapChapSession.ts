import type {
  SessionData,
  PasswordSessionOptions,
} from '@atproto/lex-password-session'
import {type DidString} from '@atproto/syntax'

import {assertSupabaseConfig} from '#/lib/supabaseConfig'
import {type app} from '#/lexicons'
import {createAuthRouter} from './auth'
import {signInAsGuest} from './auth-client'
import {
  type ApplyWrite,
  createChapchapData,
  isSupportedCollection,
  writeKind,
} from './data'
import {GUEST_READ_ONLY_MESSAGE} from './guest'
import {jsonResponse} from './http'

// Fake JWT so `isSignupQueued` (jwt-decode based) returns false without
// throwing on ChapChap's non-JWT access tokens.
const FAKE_JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.fakesig'

type ChapchapCollection =
  | 'app.bsky.feed.post'
  | 'app.bsky.feed.like'
  | 'app.bsky.feed.repost'
  | 'app.bsky.graph.follow'

/**
 * ChapChap session with the same public surface as `PasswordSession` as used
 * by `src/state/session/session-core.ts` and `create-account.ts`.
 *
 * All XRPC traffic is routed to the ChapChap engine (Supabase-backed data
 * layer + auth). No requests are made to Bluesky/atproto services.
 */
export class ChapChapSession {
  #accessToken: string
  #refreshToken: string
  #did: DidString
  /*
   * Not a `${string}.${string}` handle: guest sessions display `Guest` because
   * anonymous users are enrolled nowhere. The cast into `SessionData` happens in
   * the `session` getter.
   */
  #handle: string
  #email: string
  #emailConfirmed: boolean
  #active: boolean
  #engine: ReturnType<typeof createChapchapData>
  #auth: ReturnType<typeof createAuthRouter>
  #destroyed = false
  /** XRPC methods already reported as unimplemented, so each warns once. */
  #warnedUnimplemented = new Set<string>()

  constructor(sessionData: SessionData, hooks: PasswordSessionOptions) {
    this.#accessToken = sessionData.accessJwt
    this.#refreshToken = sessionData.refreshJwt
    this.#did = sessionData.did
    this.#handle = sessionData.handle
    this.#email = sessionData.email ?? ''
    this.#emailConfirmed = Boolean(sessionData.emailConfirmed)
    this.#active = sessionData.active ?? true

    const {url, anonKey} = assertSupabaseConfig()
    // `hooks.fetch` is the session's injected fetch (networkAwareFetch in
    // production), so Supabase requests share the app's reachability signal.
    this.#engine = createChapchapData(url, anonKey, hooks.fetch)
    this.#auth = createAuthRouter({url, anonKey, fetch: hooks.fetch})
  }

  get did(): DidString {
    return this.#did
  }

  get handle(): string {
    return this.#handle
  }

  get destroyed(): boolean {
    return this.#destroyed
  }

  get session(): SessionData {
    return {
      accessJwt: this.#accessToken || FAKE_JWT,
      active: this.#active,
      did: this.#did,
      email: this.#email,
      emailAuthFactor: false,
      emailConfirmed: this.#emailConfirmed,
      handle: this.#handle as SessionData['handle'],
      refreshJwt: this.#refreshToken || FAKE_JWT,
      status: '',
      service: this.#engine.c.origin,
    }
  }

  /**
   * Route an XRPC request to the engine and return a standard Response.
   * Auth NSIDs go to the auth router; feed/actor/repo NSIDs go to the data
   * layer. Anything the engine does not implement answers 501
   * `MethodNotImplemented` so callers surface an error instead of handing an
   * empty object to code that expects real data shapes.
   */
  async fetchHandler(path: string, init?: RequestInit): Promise<Response> {
    if (this.#destroyed) throw new Error('session disposed')
    let nsid: string
    try {
      const match = path.match(/^\/xrpc\/([^?]+)(\?.*)?$/)
      if (!match) throw new Error(`Not an XRPC path: ${path}`)
      nsid = match[1]
    } catch {
      return jsonResponse(
        {error: 'BadRequest', message: 'Invalid XRPC path'},
        400,
      )
    }

    // Auth NSIDs are handled by the auth router (signup/login/refresh/logout/getSession/resolveHandle).
    const AUTH_NSIDS = new Set([
      'com.atproto.server.describeServer',
      'com.atproto.server.createAccount',
      'com.atproto.server.createSession',
      'com.atproto.server.refreshSession',
      'com.atproto.server.deleteSession',
      'com.atproto.server.getSession',
      'com.atproto.identity.resolveHandle',
    ])
    if (AUTH_NSIDS.has(nsid)) {
      return this.#auth(path, init)
    }

    // Data NSIDs are handled by the Supabase-backed data layer.
    const headers = new Headers(init?.headers)
    const accessToken =
      headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
      this.#accessToken

    try {
      switch (nsid) {
        case 'app.bsky.feed.getTimeline': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getTimeline(
            {
              limit: params.limit ? Number(params.limit) : 50,
              cursor: params.cursor as string | undefined,
              since: params.since as string | undefined,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.feed.getFeed': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getFeed(
            {
              feed: params.feed as string,
              limit: params.limit ? Number(params.limit) : 50,
              cursor: params.cursor as string | undefined,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.feed.getAuthorFeed': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getAuthorFeed(
            {
              actor: params.actor as string,
              limit: params.limit ? Number(params.limit) : 50,
              cursor: params.cursor as string | undefined,
              filter: (params.filter as string) || 'posts_with_replies',
              includePins: Boolean(params.includePins),
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.feed.getPostThread': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getPostThread(
            {
              uri: params.uri as string,
              depth: params.depth ? Number(params.depth) : 6,
              parentHeight: params.parentHeight
                ? Number(params.parentHeight)
                : 80,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.feed.getPosts': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getPosts(
            {uris: (params.uris as string[]) || []},
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.feed.getFeedGenerators': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getFeedGenerators(
            {feeds: (params.feeds as string[]) || []},
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.actor.getPreferences': {
          const result = await this.#engine.getPreferences(accessToken)
          return jsonResponse(result)
        }
        case 'app.bsky.actor.putPreferences': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          await this.#engine.putPreferences(accessToken, {
            preferences:
              (params.preferences as app.bsky.actor.defs.Preferences) || [],
          })
          return jsonResponse({})
        }
        case 'app.bsky.graph.getFollows': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getFollows(
            {
              actor: params.actor as string,
              limit: params.limit ? Number(params.limit) : 50,
              cursor: params.cursor as string | undefined,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.graph.getFollowers': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getFollowers(
            {
              actor: params.actor as string,
              limit: params.limit ? Number(params.limit) : 50,
              cursor: params.cursor as string | undefined,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.feed.getLikes': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.getLikes(
              {
                uri: params.uri as string,
                limit: params.limit ? Number(params.limit) : 50,
                cursor: params.cursor as string | undefined,
              },
              accessToken,
            ),
          )
        }
        case 'app.bsky.feed.getRepostedBy': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.getRepostedBy(
              {
                uri: params.uri as string,
                limit: params.limit ? Number(params.limit) : 50,
                cursor: params.cursor as string | undefined,
              },
              accessToken,
            ),
          )
        }
        case 'app.bsky.actor.getProfile': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getProfile(
            {actor: params.actor as string},
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.actor.getProfiles': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getProfiles(
            {actors: (params.actors as string[]) || []},
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.actor.searchActors': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.searchActors(
            {
              q: (params.q as string) || '',
              limit: params.limit ? Number(params.limit) : 25,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.actor.searchActorsTypeahead': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.searchActorsTypeahead(
            {
              term: (params.term as string) || '',
              limit: params.limit ? Number(params.limit) : 10,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.notification.listNotifications': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.listNotifications(
            {
              limit: params.limit ? Number(params.limit) : 50,
              cursor: params.cursor as string | undefined,
              seenAt: params.seenAt as string | undefined,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.notification.getUnreadCount': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getUnreadCount(
            {seenAt: params.seenAt as string | undefined},
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.notification.updateSeen': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          await this.#engine.updateSeen(
            {seenAt: params.seenAt as string},
            accessToken,
          )
          return jsonResponse({})
        }
        case 'com.atproto.repo.getRecord': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getRecord(
            {
              repo: params.repo as string | undefined,
              collection: params.collection as string,
              rkey: params.rkey as string,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'com.atproto.repo.createRecord': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.createRecord(
            {
              collection: params.collection as ChapchapCollection,
              record: params.record,
              rkey: params.rkey as string | undefined,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'com.atproto.repo.deleteRecord': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          await this.#engine.deleteRecord(
            {
              collection: params.collection as ChapchapCollection,
              rkey: params.rkey as string,
            },
            accessToken,
          )
          return jsonResponse({})
        }
        case 'com.atproto.repo.putRecord': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.putRecord(
            {
              repo: params.repo as string | undefined,
              collection: params.collection as
                'app.bsky.feed.post' | 'app.bsky.actor.profile',
              rkey: params.rkey as string,
              record: params.record,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'com.atproto.repo.applyWrites': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const writes = (
            Array.isArray(params.writes) ? params.writes : []
          ) as ApplyWrite[]
          // Refuse before writing anything: a batch that half-applies is worse
          // than one that never starts.
          for (const write of writes) {
            if (!isSupportedCollection(write?.collection)) {
              return jsonResponse(
                {
                  error: 'MethodNotImplemented',
                  message: `${String(write?.collection)} (applyWrites)`,
                },
                501,
              )
            }
            // Only post records are editable; likes, reposts and follows are
            // create/delete only.
            if (
              writeKind(write) === 'update' &&
              write.collection !== 'app.bsky.feed.post' &&
              write.collection !== 'app.bsky.actor.profile'
            ) {
              return jsonResponse(
                {
                  error: 'MethodNotImplemented',
                  message: `update ${write.collection} (applyWrites)`,
                },
                501,
              )
            }
          }
          const result = await this.#engine.applyWrites({writes}, accessToken)
          return jsonResponse(result)
        }
        case 'com.atproto.repo.uploadBlob': {
          const body = init?.body
          let bytes: ArrayBuffer
          if (body instanceof ArrayBuffer) {
            bytes = body
          } else if (body instanceof Uint8Array) {
            bytes = body as unknown as ArrayBuffer
          } else if (typeof body === 'string') {
            bytes = new TextEncoder().encode(body).buffer
          } else {
            return jsonResponse(
              {error: 'InvalidRequest', message: 'Blob body required'},
              400,
            )
          }
          const type = headers.get('content-type') || 'application/octet-stream'
          const result = await this.#engine.uploadBlob(accessToken, {
            body: bytes,
            type,
          })
          return jsonResponse(result.data)
        }
        default: {
          // Returning an empty 200 here used to hide unimplemented features:
          // callers unwrapped `{}`, hit `undefined.something` and crashed the
          // render tree. Fail loudly instead, once per method per session.
          if (!this.#warnedUnimplemented.has(nsid)) {
            this.#warnedUnimplemented.add(nsid)
            console.warn(
              `[ChapChap] XRPC method not implemented: ${nsid}. Add it to ChapChapSession.#xrpc or hide the feature with CHAPCHAP_DEFERRED_FEATURES_OFF.`,
            )
          }
          return jsonResponse(
            {error: 'MethodNotImplemented', message: nsid},
            501,
          )
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (msg === 'NotFound') {
        return jsonResponse({error: 'NotFound', message: msg}, 404)
      }
      // The engine validates reply parents before inserting; report that as a
      // client error rather than an internal one.
      if (msg === 'Reply parent post not found') {
        return jsonResponse({error: 'InvalidRequest', message: msg}, 400)
      }
      // Profile-write validation: a client error, not a server fault.
      if (
        msg.startsWith('Display name is too long') ||
        msg.startsWith('Bio is too long') ||
        msg === 'Invalid avatar' ||
        msg === 'Avatar upload not found' ||
        msg === 'Invalid blob reference' ||
        msg === 'Cannot write to another repository'
      ) {
        return jsonResponse({error: 'InvalidRequest', message: msg}, 400)
      }
      if (
        msg.includes('Invalid school access code') ||
        msg.includes('Invalid handle') ||
        msg.includes('Account is not enrolled')
      ) {
        return jsonResponse({error: 'InvalidInviteCode', message: msg}, 400)
      }
      // Guests are read-only by design (migration 009), so a write attempt is a
      // client error with student-facing wording, not an internal failure.
      if (msg === GUEST_READ_ONLY_MESSAGE) {
        return jsonResponse({error: 'ReadOnlyGuest', message: msg}, 403)
      }
      return jsonResponse({error: 'InternalError', message: msg}, 500)
    }
  }

  /**
   * Rotate tokens and return fresh session data.
   */
  async refresh(): Promise<SessionData> {
    const res = await this.#auth('/xrpc/com.atproto.server.refreshSession', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.#refreshToken}`,
      },
    })
    if (!res.ok) throw new Error('Refresh failed')
    const data = (await res.json()) as SessionData
    this.#accessToken = data.accessJwt || FAKE_JWT
    this.#refreshToken = data.refreshJwt || FAKE_JWT
    this.#did = data.did
    this.#handle = data.handle
    this.#email = data.email ?? ''
    this.#emailConfirmed = Boolean(data.emailConfirmed)
    return this.session
  }

  /** Mark this session unusable locally without revoking its Supabase token. */
  dispose(): void {
    this.#destroyed = true
  }

  /**
   * Revoke the session server-side and mark destroyed locally.
   */
  async logout(): Promise<void> {
    try {
      // deleteSession expects the refresh token as the bearer credential.
      await this.#auth('/xrpc/com.atproto.server.deleteSession', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.#refreshToken}`,
        },
      })
    } catch {
      // ignore
    }
    this.#destroyed = true
  }

  // =========================================================================
  // Static factories mirroring PasswordSession's static API
  // =========================================================================

  static async login(
    params: {
      service: string
      identifier: string
      password: string
      authFactorToken?: string
    },
    options: PasswordSessionOptions,
  ): Promise<ChapChapSession> {
    const {url, anonKey} = assertSupabaseConfig()
    const auth = createAuthRouter({url, anonKey, fetch: options.fetch})
    const res = await auth('/xrpc/com.atproto.server.createSession', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        identifier: params.identifier,
        password: params.password,
      }),
    })
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as {
        message?: string
      }
      throw new Error(err?.message || 'Login failed')
    }
    const data = (await res.clone().json()) as SessionData
    return new ChapChapSession(
      {
        ...data,
        accessJwt: data.accessJwt || FAKE_JWT,
        refreshJwt: data.refreshJwt || FAKE_JWT,
        status: '',
        service: url,
      },
      options,
    )
  }

  static async createAccount(
    params: {
      email: string
      password: string
      handle: string
      inviteCode?: string
      birthDate?: Date
      verificationPhone?: string
      verificationCode?: string
    },
    options: PasswordSessionOptions & {service: string},
  ): Promise<ChapChapSession> {
    const {url, anonKey} = assertSupabaseConfig()
    const auth = createAuthRouter({url, anonKey, fetch: options.fetch})
    const res = await auth('/xrpc/com.atproto.server.createAccount', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        email: params.email,
        password: params.password,
        handle: params.handle,
        inviteCode: params.inviteCode,
      }),
    })
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as {
        message?: string
      }
      throw new Error(err?.message || 'Create account failed')
    }
    const data = (await res.clone().json()) as SessionData
    return new ChapChapSession(
      {
        ...data,
        accessJwt: data.accessJwt || FAKE_JWT,
        refreshJwt: data.refreshJwt || FAKE_JWT,
        status: '',
        service: url,
      },
      options,
    )
  }

  static async resume(
    sessionData: SessionData,
    hooks: PasswordSessionOptions,
  ): Promise<ChapChapSession> {
    return new ChapChapSession(sessionData, hooks)
  }

  /**
   * Start a read-only guest session for one school network.
   *
   * An anonymous Supabase user is created first, then `chapchap_guest_redeem`
   * exchanges the school access code for a grant. A rejected code discards the
   * anonymous user, so the caller only ever sees the exact rejection message and
   * never holds a session that cannot browse anything.
   */
  static async guestLogin(
    params: {schoolId: string; code: string},
    hooks: PasswordSessionOptions,
  ): Promise<ChapChapSession> {
    const {url} = assertSupabaseConfig()
    const session = await signInAsGuest(params)
    return new ChapChapSession(
      {
        accessJwt: session.accessToken || FAKE_JWT,
        active: true,
        did: session.did as DidString,
        email: session.email,
        emailAuthFactor: false,
        emailConfirmed: session.emailConfirmed,
        handle: session.handle as SessionData['handle'],
        refreshJwt: session.refreshToken || FAKE_JWT,
        status: '',
        service: url,
      },
      hooks,
    )
  }
}

function parseXrpcParams(
  path: string,
  init?: RequestInit,
): {nsid: string; params: Record<string, unknown>} {
  const match = path.match(/^\/xrpc\/([^?]+)(\?.*)?$/)
  if (!match) throw new Error(`Not an XRPC path: ${path}`)
  const nsid = match[1]
  const params: Record<string, unknown> = {}
  if (match[2]) {
    for (const [k, v] of new URLSearchParams(match[2].slice(1))) {
      const existing = params[k]
      if (existing === undefined) params[k] = v
      else if (Array.isArray(existing)) params[k] = [...existing, v]
      else params[k] = [existing, v]
    }
  }
  let body: unknown
  if (init?.body) {
    try {
      body = JSON.parse(String(init.body))
    } catch {
      body = String(init.body)
    }
  }
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      if (!(k in params)) params[k] = v
    }
  }
  return {nsid, params}
}
