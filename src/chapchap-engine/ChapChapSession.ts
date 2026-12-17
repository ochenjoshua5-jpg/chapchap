import type {
  SessionData,
  PasswordSessionOptions,
} from '@atproto/lex-password-session'
import {type DidString} from '@atproto/syntax'

import {assertSupabaseConfig} from '#/lib/supabaseConfig'
import {
  type ApplyWrite,
  type ChapchapCollection,
  createChapchapData,
  ChapchapRequestError,
  isSupportedCollection,
  writeKind,
} from './data'
import {createAuthRouter} from './auth'
import {signInAsGuest} from './auth-client'
import {jsonResponse, SessionTokenError, userFacingError} from './http'
import {recordXrpcCall} from './request-log'
import {GUEST_READ_ONLY_MESSAGE} from './guest'
import {NO_RESTRICTIONS_AGE_ASSURANCE_CONFIG} from '#/ageAssurance/const'
import {type app, type chat} from '#/lexicons'
import {resolveContentType, toArrayBuffer} from './blob-body'

// Fake JWT so `isSignupQueued` (jwt-decode based) returns false without
// throwing on ChapChap's non-JWT access tokens.
const FAKE_JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.fakesig'

class RefreshResponseError extends Error {
  constructor(readonly status: number) {
    super('Session refresh failed')
  }
}

class RefreshUnavailableError extends Error {
  constructor() {
    super('Session refresh temporarily unavailable')
  }
}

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
  #hooks: PasswordSessionOptions
  #destroyed = false
  #refreshPromise: Promise<string> | undefined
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
    this.#hooks = hooks

    const {url, anonKey} = assertSupabaseConfig()
    // `hooks.fetch` is the session's injected fetch (networkAwareFetch in
    // production), so Supabase requests share the app's reachability signal.
    this.#engine = createChapchapData(url, anonKey, hooks.fetch, token =>
      this.#refreshAccessToken(token),
    )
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
  /**
   * Serve one XRPC request.
   *
   * This is a thin recording wrapper: every answer, including the ones built by
   * the catch block below, passes through {@link recordXrpcCall} so the dev log
   * and the screen audit see the same status the caller does.
   */
  async fetchHandler(path: string, init?: RequestInit): Promise<Response> {
    const nsid = path.match(/^\/xrpc\/([^?]+)/)?.[1] ?? ''
    try {
      const response = await this.#dispatch(path, init)
      /*
       * The entry is recorded as a mutable object so the error code can be
       * filled in from the cloned body a tick later. `Response.body` is
       * single-use and the caller owns this one, so the clone is what gets
       * read - and an audit reads the log after the calls have settled.
       */
      const entry = {
        nsid,
        status: response.status,
        error: undefined as string | undefined,
        unimplemented: response.status === 501,
      }
      recordXrpcCall(entry)
      if (response.status < 200 || response.status >= 300) {
        void response
          .clone()
          .json()
          .then((body: {error?: unknown}) => {
            if (typeof body?.error === 'string') entry.error = body.error
          })
          .catch(() => {})
      }
      return response
    } catch (e) {
      recordXrpcCall({
        nsid,
        status: 500,
        error: e instanceof Error ? e.name : 'Unknown',
      })
      throw e
    }
  }

  async #dispatch(path: string, init?: RequestInit): Promise<Response> {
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
      if (
        nsid === 'com.atproto.identity.resolveHandle' ||
        nsid === 'com.atproto.server.getSession'
      ) {
        const headers = new Headers(init?.headers)
        if (!headers.has('authorization') && this.#accessToken) {
          headers.set('authorization', `Bearer ${this.#accessToken}`)
        }
        return this.#auth(path, {...init, headers})
      }
      return this.#auth(path, init)
    }

    // Data NSIDs are handled by the Supabase-backed data layer.
    const headers = new Headers(init?.headers)
    const accessToken =
      headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
      this.#accessToken

    try {
      switch (nsid) {
        case 'app.bsky.labeler.getServices': {
          return jsonResponse({views: []})
        }
        case 'com.atproto.moderation.createReport': {
          const {params} = parseXrpcParams(path, init)
          const reasonType = String(params.reasonType ?? '')
          const reason = String(params.reason ?? '').trim()
          await this.#engine.createReport(
            {reason, reasonType, subject: params.subject},
            accessToken,
          )
          return jsonResponse({})
        }
        case 'chat.bsky.actor.getStatus': {
          return jsonResponse(await this.#engine.getChatStatus(accessToken))
        }
        case 'chat.bsky.convo.getUnreadCounts': {
          return jsonResponse(await this.#engine.getUnreadCounts(accessToken))
        }
        case 'chat.bsky.convo.getConvo': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.getConvo(
              {convoId: params.convoId as string},
              accessToken,
            ),
          )
        }
        case 'chat.bsky.convo.getConvoForMembers': {
          const {params} = parseXrpcParams(path, init)
          const members = Array.isArray(params.members)
            ? params.members.map(String)
            : params.members === undefined
              ? []
              : [String(params.members)]
          return jsonResponse(
            await this.#engine.getConvoForMembers({members}, accessToken),
          )
        }
        case 'chat.bsky.convo.getConvoAvailability': {
          const {params} = parseXrpcParams(path, init)
          const members = Array.isArray(params.members)
            ? params.members.map(String)
            : params.members === undefined
              ? []
              : [String(params.members)]
          return jsonResponse(
            await this.#engine.getConvoAvailability({members}, accessToken),
          )
        }
        case 'chat.bsky.convo.listConvos': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.listConvos(
              {
                limit:
                  params.limit === undefined ? undefined : Number(params.limit),
                cursor: params.cursor as string | undefined,
                status: params.status as string | undefined,
                readState: params.readState as string | undefined,
                kind: params.kind as string | undefined,
                lockStatus: params.lockStatus as string | undefined,
              },
              accessToken,
            ),
          )
        }
        case 'chat.bsky.convo.listConvoRequests': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.listConvoRequests(
              {
                limit:
                  params.limit === undefined ? undefined : Number(params.limit),
                cursor: params.cursor as string | undefined,
              },
              accessToken,
            ),
          )
        }
        case 'chat.bsky.convo.getConvoMembers': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.getConvoMembers(
              {
                convoId: params.convoId as string,
                limit:
                  params.limit === undefined ? undefined : Number(params.limit),
                cursor: params.cursor as string | undefined,
              },
              accessToken,
            ),
          )
        }
        case 'chat.bsky.convo.getMessages': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.getMessages(
              {
                convoId: params.convoId as string,
                limit:
                  params.limit === undefined ? undefined : Number(params.limit),
                cursor: params.cursor as string | undefined,
              },
              accessToken,
            ),
          )
        }
        case 'chat.bsky.convo.sendMessage': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.sendMessage(
              {
                convoId: params.convoId as string,
                message: params.message as any,
                clientMessageId: params.clientMessageId as string | undefined,
              },
              accessToken,
            ),
          )
        }
        case 'chat.bsky.convo.sendMessageBatch': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.sendMessageBatch(
              {items: params.items as any},
              accessToken,
            ),
          )
        }
        case 'chat.bsky.convo.updateRead': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.updateRead(
              {
                convoId: params.convoId as string,
                messageId: params.messageId as string | undefined,
              },
              accessToken,
            ),
          )
        }
        case 'chat.bsky.convo.updateAllRead': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.updateAllRead(
              {status: params.status as 'request' | 'accepted' | undefined},
              accessToken,
            ),
          )
        }
        case 'chat.bsky.convo.acceptConvo': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.acceptConvo(
              {convoId: params.convoId as string},
              accessToken,
            ),
          )
        }
        case 'chat.bsky.convo.muteConvo': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.muteConvo(
              {convoId: params.convoId as string},
              accessToken,
            ),
          )
        }
        case 'chat.bsky.convo.unmuteConvo': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.unmuteConvo(
              {convoId: params.convoId as string},
              accessToken,
            ),
          )
        }
        case 'chat.bsky.convo.leaveConvo': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.leaveConvo(
              {convoId: params.convoId as string},
              accessToken,
            ),
          )
        }
        case 'chat.bsky.convo.deleteMessageForSelf': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.deleteMessageForSelf(
              {
                convoId: params.convoId as string,
                messageId: params.messageId as string,
              },
              accessToken,
            ),
          )
        }
        case 'chat.bsky.convo.addReaction':
        case 'chat.bsky.convo.removeReaction': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.setReaction(
              {
                convoId: params.convoId as string,
                messageId: params.messageId as string,
                value: params.value as string,
                add: nsid === 'chat.bsky.convo.addReaction',
              },
              accessToken,
            ),
          )
        }
        case 'chat.bsky.convo.getLog': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.getLog(
              {cursor: params.cursor as string | undefined},
              accessToken,
            ),
          )
        }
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
        case 'app.bsky.graph.getSuggestedFollowsByActor': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getSuggestedFollowsByActor(
            {
              actor: params.actor as string,
              limit: params.limit ? Number(params.limit) : 25,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.graph.getKnownFollowers': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getKnownFollowers(
            {
              actor: params.actor as string,
              limit: params.limit ? Number(params.limit) : 50,
              cursor: params.cursor as string | undefined,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.graph.getRelationships': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const others = Array.isArray(params.others)
            ? params.others.map(String)
            : params.others === undefined
              ? []
              : [String(params.others)]
          const result = await this.#engine.getRelationships(
            {actor: params.actor as string | undefined, others},
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.graph.getMutes': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getMutes(
            {
              limit: params.limit ? Number(params.limit) : 50,
              cursor: params.cursor as string | undefined,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.feed.getQuotes': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getQuotes(
            {
              uri: params.uri as string,
              limit: params.limit ? Number(params.limit) : 50,
              cursor: params.cursor as string | undefined,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.actor.getSuggestions': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getSuggestions(
            {
              limit: params.limit ? Number(params.limit) : 50,
              cursor: params.cursor as string | undefined,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.unspecced.getSuggestedUsers':
        case 'app.bsky.unspecced.getSuggestedUsersForExplore': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getSuggestedUsers(
            {
              category: params.category as string | undefined,
              limit: params.limit ? Number(params.limit) : 25,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.unspecced.getSuggestedUsersSkeleton': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getSuggestedUsersSkeleton(
            {limit: params.limit ? Number(params.limit) : 25},
            accessToken,
          )
          return jsonResponse(result)
        }
        /*
         * Runtime config and push registration are not per-screen calls - a
         * signed-in client fires them on its own - so a 501 here shows up as a
         * console error on launch and in the XRPC audit, even though the caller
         * catches it.
         *
         * `getConfig` is answered with the configuration this backend actually
         * has: trends/live/topics are off because none of them exist here, and
         * `checkEmailConfirmed` stays false because sign-in does not gate on a
         * confirmed address.
         */
        case 'app.bsky.unspecced.getConfig': {
          return jsonResponse({
            checkEmailConfirmed: false,
            liveNow: [],
          })
        }
        /*
         * Push tokens are stored on the device and re-registered on launch. There
         * is no push service behind this engine, so registration is accepted and
         * forgotten rather than refused: refusing makes the client retry forever
         * and log an error the user cannot act on.
         */
        case 'app.bsky.notification.registerPush':
        case 'app.bsky.notification.unregisterPush': {
          return jsonResponse({})
        }
        case 'app.bsky.feed.getSuggestedFeeds': {
          // No feed generators exist on this backend; the lexicon's empty list
          // is the correct answer and lets the surface render its empty state.
          return jsonResponse({feeds: []})
        }
        case 'app.bsky.feed.getActorLikes': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getActorLikes(
            {
              actor: params.actor as string,
              limit: params.limit ? Number(params.limit) : 50,
              cursor: params.cursor as string | undefined,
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
        case 'app.bsky.feed.getFeedGenerator': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getFeedGenerator(
            {feed: params.feed as string},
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
            preferences: (params.preferences as any[]) || [],
          })
          return jsonResponse({})
        }
        case 'app.bsky.graph.getBlocks': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.getBlocks(
              {
                limit:
                  params.limit === undefined ? undefined : Number(params.limit),
                cursor: params.cursor as string | undefined,
              },
              accessToken,
            ),
          )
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
          return jsonResponse({
            ...result,
            $type: 'app.bsky.actor.defs#profileViewDetailed',
          })
        }
        case 'app.bsky.actor.getProfiles': {
          const {nsid: _nsid, params} = parseXrpcParams(path, init)
          const result = await this.#engine.getProfiles(
            {actors: (params.actors as string[]) || []},
            accessToken,
          )
          return jsonResponse({
            ...result,
            profiles: result.profiles.map(profile => ({
              ...profile,
              $type: 'app.bsky.actor.defs#profileViewDetailed',
            })),
          })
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
          const {params} = parseXrpcParams(path, init)
          const result = await this.#engine.listNotifications(
            {
              limit: params.limit ? Number(params.limit) : 50,
              cursor: params.cursor as string | undefined,
              reasons: Array.isArray(params.reasons)
                ? params.reasons.map(String)
                : undefined,
            },
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'app.bsky.unspecced.getSuggestedFeeds':
        case 'app.bsky.unspecced.getPopularFeedGenerators': {
          // ChapChap has no community feed-generator directory. An empty
          // lexicon-valid result is preferable to presenting discovery as broken.
          return jsonResponse({feeds: []})
        }
        case 'app.bsky.notification.getGroupedNotifications': {
          const {params} = parseXrpcParams(path, init)
          const result = await this.#engine.getGroupedNotifications(
            {
              feed: (params.feed as string) || 'all',
              limit: params.limit ? Number(params.limit) : 30,
              cursor: params.cursor as string | undefined,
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
          const {params} = parseXrpcParams(path, init)
          await this.#engine.updateSeen(
            {seenAt: params.seenAt as string},
            accessToken,
          )
          return jsonResponse({})
        }
        /*
         * Notification preferences. Upstream keeps the app preferences on the
         * appview and the chat ones on the chat service; both are answered from
         * the engine's own per-account row so the settings screen resolves
         * instead of showing "Failed to load notification settings".
         *
         * `putPreferencesV2` and the chat `putPreferences` both accept a partial
         * body and return the resulting preferences, which is what the client
         * caches. Guests are answered with defaults on read and refused on
         * write, keeping their settings read-only.
         */
        case 'app.bsky.notification.getPreferences': {
          return jsonResponse(
            await this.#engine.getNotificationPreferences(accessToken),
          )
        }
        case 'app.bsky.notification.putPreferencesV2': {
          const {params} = parseXrpcParams(path, init)
          const update =
            params as Partial<app.bsky.notification.defs.Preferences>
          return jsonResponse(
            await this.#engine.putNotificationPreferences(accessToken, update),
          )
        }
        case 'chat.bsky.notification.getPreferences': {
          return jsonResponse(
            await this.#engine.getChatNotificationPreferences(accessToken),
          )
        }
        case 'chat.bsky.notification.putPreferences': {
          const {params} = parseXrpcParams(path, init)
          const update =
            params as Partial<chat.bsky.notification.defs.Preferences>
          return jsonResponse(
            await this.#engine.putChatNotificationPreferences(
              accessToken,
              update,
            ),
          )
        }
        /*
         * Activity subscriptions have no table: there is no activity feed to
         * subscribe to. An empty list is a valid answer, so the "Activity from
         * others" screen shows its empty state instead of an error.
         */
        case 'app.bsky.notification.listActivitySubscriptions': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.listActivitySubscriptions(
              {
                limit: params.limit ? Number(params.limit) : undefined,
                cursor: params.cursor as string | undefined,
              },
              accessToken,
            ),
          )
        }
        case 'app.bsky.notification.putActivitySubscription': {
          const {params} = parseXrpcParams(path, init)
          return jsonResponse(
            await this.#engine.putActivitySubscription(
              {
                subject: params.subject as string,
                activitySubscription:
                  params.activitySubscription as app.bsky.notification.defs.ActivitySubscription,
              },
              accessToken,
            ),
          )
        }
        case 'app.bsky.notification.registerPush': {
          // ChapChap has no push courier. Upstream returns
          // MethodNotImplemented in this configuration too.
          return jsonResponse(
            {
              error: 'MethodNotImplemented',
              message: 'Push notification registration is not configured',
            },
            501,
          )
        }
        case 'app.bsky.ageassurance.getConfig': {
          return jsonResponse(NO_RESTRICTIONS_AGE_ASSURANCE_CONFIG)
        }
        case 'app.bsky.ageassurance.getState': {
          // Age assurance is intentionally disabled for the school app. Keep a
          // valid no-restrictions response for any older client that still asks.
          return jsonResponse({
            state: {status: 'unknown', access: 'full'},
            metadata: {},
          })
        }
        case 'app.bsky.ageassurance.begin': {
          // The verification flow is disabled; this valid no-op state prevents
          // a stale UI from turning the missing third-party verifier into 501.
          return jsonResponse({status: 'unknown', access: 'full'})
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
              repo: params.repo as string | undefined,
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
              repo: params.repo as string | undefined,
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
                | 'app.bsky.feed.post'
                | 'app.bsky.actor.profile'
                | 'chat.bsky.actor.declaration',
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
              write.collection !== 'app.bsky.actor.profile' &&
              write.collection !== 'chat.bsky.actor.declaration'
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
          const result = await this.#engine.applyWrites(
            {repo: params.repo as string | undefined, writes},
            accessToken,
          )
          return jsonResponse(result)
        }
        case 'com.atproto.repo.uploadBlob': {
          /*
           * Normalise whatever the client handed us. `upload-blob.ts` passes a
           * Blob, React Native's fetch passes views and streams, and a typed
           * array from another realm fails `instanceof` - so all shape
           * detection lives in `toArrayBuffer` rather than here.
           */
          const parsed = await toArrayBuffer(init?.body)
          if (!parsed.ok) {
            return jsonResponse(parsed.error, 400)
          }
          /*
           * A missing or generic content type is sniffed from the bytes: the
           * engine rebuilds the image from this string, so
           * "application/octet-stream" would render as a broken picture.
           */
          const type = resolveContentType(
            headers.get('content-type'),
            parsed.bytes,
          )
          const result = await this.#engine.uploadBlob(accessToken, {
            body: parsed.bytes as unknown as ArrayBuffer,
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
      if (e instanceof SessionTokenError) {
        return jsonResponse({error: e.code}, e.status)
      }
      if (e instanceof RefreshUnavailableError) {
        return jsonResponse({error: 'UpstreamFailure'}, 503)
      }
      if (
        e instanceof ChapchapRequestError &&
        e.message === 'Please remove offensive language'
      ) {
        return jsonResponse({error: 'InvalidRequest', message: e.message}, 400)
      }
      if (e instanceof ChapchapRequestError) {
        return jsonResponse(
          {
            error: e.code || 'UpstreamFailure',
            code: e.code,
            message: e.message,
            details: e.details,
          },
          e.status,
        )
      }
      const msg = e instanceof Error ? e.message : String(e)
      const chatError = [
        ['CHAPCHAP_CHAT_NOT_AUTHORIZED', 'AuthenticationRequired'],
        ['CHAPCHAP_CHAT_INVALID_CONVO', 'InvalidConvo'],
        ['CHAPCHAP_CHAT_RECIPIENT_NOT_FOUND', 'RecipientNotFound'],
        ['CHAPCHAP_CHAT_BLOCKED_ACTOR', 'BlockedActor'],
        ['CHAPCHAP_CHAT_BLOCKED_SUBJECT', 'BlockedSubject'],
        ['CHAPCHAP_CHAT_MESSAGES_DISABLED', 'MessagesDisabled'],
        ['CHAPCHAP_CHAT_NOT_FOLLOWED_BY_SENDER', 'NotFollowedBySender'],
        ['CHAPCHAP_CHAT_REPLY_TARGET_NOT_FOUND', 'ReplyTargetNotFound'],
        ['CHAPCHAP_CHAT_ALREADY_LEFT', 'AlreadyLeftConvo'],
        ['CHAPCHAP_CHAT_MESSAGE_DELETE_NOT_ALLOWED', 'MessageDeleteNotAllowed'],
        ['CHAPCHAP_CHAT_REACTION_MESSAGE_DELETED', 'ReactionMessageDeleted'],
        ['CHAPCHAP_CHAT_REACTION_LIMIT_REACHED', 'ReactionLimitReached'],
        ['CHAPCHAP_CHAT_REACTION_INVALID_VALUE', 'ReactionInvalidValue'],
        ['CHAPCHAP_CHAT_INVALID_REQUEST', 'InvalidRequest'],
      ].find(([needle]) => msg.includes(needle))
      if (chatError) {
        return jsonResponse(
          {error: chatError[1], message: msg},
          chatError[1] === 'AuthenticationRequired' ? 401 : 400,
        )
      }
      if (msg === 'NotFound') {
        return jsonResponse({error: 'NotFound', message: msg}, 404)
      }
      if (msg === 'Please remove offensive language') {
        return jsonResponse({error: 'InvalidRequest', message: msg}, 400)
      }
      if (
        msg === 'A report reason is required' ||
        msg === 'Invalid report subject' ||
        msg === 'Invalid report post reference' ||
        msg === 'Unsupported report subject'
      ) {
        return jsonResponse({error: 'InvalidRequest', message: msg}, 400)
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
        msg === 'Invalid banner' ||
        msg === 'Banner upload not found' ||
        msg === 'Invalid blob reference' ||
        msg.startsWith('Blob exceeds the ') ||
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

  /** Rotate tokens once even when several expired requests arrive together. */
  async #refreshAccessToken(expiredAccessToken: string): Promise<string> {
    if (expiredAccessToken !== this.#accessToken) return this.#accessToken
    if (!this.#refreshPromise) {
      const pending = (async () => {
        try {
          const res = await this.#auth(
            '/xrpc/com.atproto.server.refreshSession',
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${this.#refreshToken}`,
              },
            },
          )
          if (!res.ok) throw new RefreshResponseError(res.status)
          const data = (await res.json()) as SessionData
          this.#accessToken = data.accessJwt || FAKE_JWT
          this.#refreshToken = data.refreshJwt || FAKE_JWT
          this.#did = data.did
          this.#handle = data.handle
          this.#email = data.email ?? ''
          this.#emailConfirmed = Boolean(data.emailConfirmed)
          const hookThis = this as unknown as ThisParameterType<
            NonNullable<PasswordSessionOptions['onUpdated']>
          >
          await this.#hooks.onUpdated?.call(hookThis, this.session)
          return this.#accessToken
        } catch (error) {
          // Only an explicit client rejection means the refresh token is no
          // longer usable. Network failures and server errors are transient;
          // do not erase a student's stored session for those.
          if (!(error instanceof RefreshResponseError) || error.status >= 500) {
            throw new RefreshUnavailableError()
          }
          const code = error.status === 400 ? 'ExpiredToken' : 'InvalidToken'
          const status = code === 'ExpiredToken' ? 400 : 401
          this.#destroyed = true
          const hookThis = this as unknown as ThisParameterType<
            NonNullable<PasswordSessionOptions['onDeleted']>
          >
          await this.#hooks.onDeleted?.call(hookThis, this.session)
          throw new SessionTokenError(code, status)
        }
      })()
      this.#refreshPromise = pending
      void pending
        .finally(() => {
          if (this.#refreshPromise === pending) this.#refreshPromise = undefined
        })
        .catch(() => {})
    }
    return this.#refreshPromise
  }

  /** Rotate tokens and return fresh session data. */
  async refresh(): Promise<SessionData> {
    await this.#refreshAccessToken(this.#accessToken)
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
      throw userFacingError(err?.message || 'Login failed')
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
    const session = new ChapChapSession(sessionData, hooks)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        session.refresh(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Session resume timed out')),
            10_000,
          )
        }),
      ])
      return session
    } catch (error) {
      session.dispose()
      throw error
    } finally {
      if (timer) clearTimeout(timer)
    }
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

const ARRAY_XRPC_PARAMS = new Set([
  'accounts',
  'actors',
  'alsoKnownAs',
  'authors',
  'cids',
  'codes',
  'contacts',
  'convoIds',
  'dids',
  'domains',
  'embeddedAtUris',
  'excludeAuthors',
  'excludeDomains',
  'excludeEmbeddedAtUris',
  'excludeHashtags',
  'excludeLanguages',
  'excludeMentions',
  'excludeUrls',
  'feeds',
  'forAccounts',
  'hashtags',
  'interactions',
  'items',
  'langs',
  'languages',
  'members',
  'mentions',
  'others',
  'purposes',
  'reasons',
  'records',
  'rotationKeys',
  'sections',
  'sources',
  'tag',
  'uriPatterns',
  'uris',
  'urls',
  'writes',
])

export function parseXrpcParams(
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
      if (existing === undefined) params[k] = ARRAY_XRPC_PARAMS.has(k) ? [v] : v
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
