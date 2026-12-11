# ChapChap engine route coverage

This page records the XRPC surface served by `ChapChapSession` and the separate
Supabase auth router. It is a compatibility checklist for the client when it is
configured against the ChapChap engine; it is not a claim that the engine is a
full Bluesky AppView or PDS.

## Routing contract

- `src/chapchap-engine/ChapChapSession.ts` dispatches supported data XRPCs.
- `src/chapchap-engine/auth.ts` dispatches authentication and identity XRPCs.
- Every other XRPC returns **501 `MethodNotImplemented`** with the requested
  NSID in the response body. It must not return an empty 200 response that lets
  a caller crash while unwrapping missing data.
- `src/chapchap-engine/unimplemented-xrpc.test.ts` keeps that 501 contract
  covered, including representative routes for the deferred feature families
  below. The corresponding implementation suites are listed in the final
  column of the supported-route tables.

## Implemented routes

| XRPC | Behavior / limits | Coverage |
| --- | --- | --- |
| `com.atproto.server.describeServer` | ChapChap service metadata and available school handle domains. | `auth.test.ts` |
| `com.atproto.server.createAccount` | Creates a Supabase-backed account using a valid ChapChap school handle and signup access code. | `auth.test.ts`, `auth-client.test.ts` |
| `com.atproto.server.createSession` | Signs in with an email address and password. | `auth.test.ts`, `auth-client.test.ts` |
| `com.atproto.server.refreshSession` | Rotates a Supabase refresh token. | `auth.test.ts`, `auth-client.test.ts` |
| `com.atproto.server.deleteSession` | Revokes the session. | `auth.test.ts`, `auth-client.test.ts` |
| `com.atproto.server.getSession` | Returns the active account/session view. | `auth.test.ts`, `auth-client.test.ts` |
| `com.atproto.identity.resolveHandle` | Resolves ChapChap handles to the engine's synthetic DID. | `auth.test.ts`, `data.test.ts` |
| `app.bsky.feed.getTimeline` | Reads the account's following timeline. | `data.test.ts` |
| `app.bsky.feed.getFeed` | Reads a ChapChap-owned feed. | `data.test.ts`, `feeds.test.ts` |
| `app.bsky.feed.getAuthorFeed` | Reads an author's posts and replies. | `data.test.ts` |
| `app.bsky.feed.getPostThread` | Reads a post thread from the Supabase-backed posts. | `data.test.ts` |
| `app.bsky.feed.getPosts` | Batch-reads known post URIs. | `data.test.ts` |
| `app.bsky.feed.getFeedGenerators` | Resolves only the four built-in ChapChap feed catalogue entries; unknown URIs are omitted. This is not the single-generator detail endpoint. | `feeds.test.ts` |
| `app.bsky.actor.getPreferences` / `putPreferences` | Reads and writes the account's stored preferences. Guest reads receive safe defaults; guests cannot write. | `data.test.ts` |
| `app.bsky.actor.getProfile` / `getProfiles` | Reads ChapChap profiles. | `data.test.ts` |
| `app.bsky.actor.searchActorsTypeahead` | Searches ChapChap profiles. | `data.test.ts` |
| `app.bsky.notification.listNotifications` | Reads ChapChap notifications. | `data.test.ts` |
| `app.bsky.notification.getUnreadCount` / `updateSeen` | Reads and updates the account's notification seen time. | `data.test.ts` |
| `com.atproto.repo.createRecord` / `deleteRecord` | Supports only `app.bsky.feed.post`, `app.bsky.feed.like`, `app.bsky.feed.repost`, and `app.bsky.graph.follow`. | `data.test.ts`, `apply-writes.test.ts` |
| `com.atproto.repo.putRecord` | Updates post records only. | `apply-writes.test.ts` |
| `com.atproto.repo.applyWrites` | Validates a whole batch before writing. Creates/deletes are limited to the supported collections above; updates are limited to posts. Unsupported collections and non-post updates fail with 501 before any write is applied. | `apply-writes.test.ts` |
| `com.atproto.repo.uploadBlob` | Uploads supported media through the configured Supabase-backed storage path. | `image.test.ts` |

The synthetic built-in feed catalogue and the write-collection allowlist are
implemented in `src/chapchap-engine/feeds.ts` and `src/chapchap-engine/data.ts`.
The Discover surface uses ChapChap's `all-naalya` feed. The Following V2 Home
feed stays on Following when the timeline ends; it does not fall back to an
external Discover stream (`src/features/followingV2/home/queries/postFeed.test.tsx`).
Guests are browse-only; they cannot create or modify account records.

## Known unsupported route families

These routes intentionally remain unimplemented. Client surfaces that would
poll or depend on them are hidden, disabled, given safe defaults, or prevented
from dispatching the request while the corresponding feature flag is off.

| Route family / representative NSIDs | Current client handling |
| --- | --- |
| Age assurance: `app.bsky.ageassurance.getConfig`, `getState`, `begin`; service-auth for the begin flow | `EXPO_PUBLIC_CHAPCHAP_AGE_ASSURANCE_OFF` defaults to `true`. Server AA reads and verification are skipped; local birthdate/minimum-age checks remain active. Required account preferences/birthdate reads still run, and failures remain visible to the signed-in user. |
| Handle-availability suggestions: `com.atproto.temp.checkHandleAvailability` | Signup checks handle availability directly against the ChapChap Supabase profile table. Suggestion/typeahead UI is disabled; no request is sent to an upstream identity service. |
| Actor declarations and post-policy records: `com.atproto.repo.getRecord` | Actor-declaration reads are skipped when age assurance or deferred features are off, and optional lookup failures are isolated from required preferences. Threadgate/postgate reads and writes are guarded while deferred features are off; their helpers raise typed unsupported-feature errors, and post publishing rejects non-default reply/embed settings before any write. Default interaction-setting editing is hidden/gated, and its mutation refuses updates while deferred features are off (the underlying preferences XRPC is implemented). |
| Chat and group messaging: `chat.bsky.*`, including `chat.bsky.convo.getLog` and `getUnreadCounts` | `EXPO_PUBLIC_CHAPCHAP_DEFERRED_FEATURES_OFF` defaults to `true`. Messages screens, the root event-bus poller, unread badges, chat notification settings, join-link previews, and chat declaration writes are guarded. |
| Lists: `app.bsky.graph.getList`, `getLists`, list membership/mute/block reads | List navigation and list queries are gated; saved/pinned list hydration skips list items; link resolution does not dispatch unsupported list reads. List, list-item, mute/block, and reference-list mutation helpers also reject calls with typed unsupported-feature errors while deferred features are off. |
| Starter packs: `app.bsky.graph.getStarterPack` and other starter-pack reads | Starter-pack screens and queries are gated. Onboarding treats a missing optional starter-pack read as non-fatal and continues. Starter-pack/list opt-out and record mutations are guarded. Member additions/deletions use the list-membership guards, and the starter-pack-to-list dialog blocks direct member reads and `applyWrites` calls. |
| Single feed details and feed recommendations: `app.bsky.feed.getFeedGenerator`, `app.bsky.unspecced.getPopularFeedGenerators`, `getSuggestedFeeds` | Feed detail/recommendation queries are gated; custom-feed link resolution fails with a typed unsupported-feature error before making the request. Batch `getFeedGenerators` remains implemented for the built-in catalogue. |
| Trends and suggestion endpoints: `app.bsky.unspecced.getTrends`, `getSuggestedUsersForDiscover`, `getSuggestedUsersForExplore`, `getSuggestedUsersForSeeMore`, `getSuggestedOnboardingUsers`, `getSuggestedStarterPacks` | Their query hooks and native trending-widget background task are gated. |
| Video/GIF uploads and video-feed discovery | The video service has no ChapChap backend implementation. Video/GIF upload entry points, multipart upload helpers, and upload-limit lookup fail locally with `UnsupportedFeatureError`; the composer explains the limitation, MIME helpers remain available for metadata, and video-feed discovery is disabled. The separate GIF-search/embed integration is not an engine upload route. Image blob uploads remain available through the implemented storage path. The upload-limit test in `src/lib/media/video/__tests__/upload.shared.test.ts` verifies the failure does not call a client. |
| Service configuration: `app.bsky.unspecced.getConfig` | The query is disabled and uses conservative defaults. In particular, missing config keeps email-confirmation checks enabled rather than weakening that signup/account protection. |
| Labeler metadata: `app.bsky.labeler.getServices` | Labeler metadata query hooks are disabled while deferred features are off. |
| Moderation proxy: `tools.ozone.inbox.getUnreadCount` | The root-mounted unread-count query is disabled while deferred features or optional integrations are off. |
| Drafts and other AppView/PDS XRPCs not listed as implemented above | Not part of the engine route surface; each unmatched request receives the standard 501 response. |

`EXPO_PUBLIC_CHAPCHAP_DEFERRED_FEATURES_OFF` defaults to `true`; setting it to
`false` opts into the deferred UI and its requests. It does **not** implement the
missing routes. Only turn it off after the corresponding engine routes exist.

## Non-XRPC integrations and required safety behavior

Geolocation, GrowthBook, telemetry, app config, and live-event config are HTTP
integrations rather than routes in the engine switch. Geolocation uses an empty
fallback and updates asynchronously; app startup does not wait for its network
request. Age-assurance config prefetch, GrowthBook, app config, and live-event
prefetches are optional/background work and cannot prevent session creation or
restoration. `EXPO_PUBLIC_CHAPCHAP_OPTIONAL_INTEGRATIONS_OFF=true` disables
nonessential telemetry/config integrations; it does not disable authentication,
Supabase-backed app data, or required account-data error handling.

## Safety invariants

- Signup still requires a birthdate and rejects users below `MIN_ACCESS_AGE`;
  when server AA config is unavailable, the local fallback keeps the minimum at
  13 rather than granting access on a missing config response.
- Signed-in shell access still waits for required account preferences/birthdate
  data. If that read fails, the user sees the existing data-unavailable/retry
  state; the failure is not converted into empty account data.
- Optional GrowthBook or AA prefetch errors are logged but do not dispose an
  otherwise valid session or block login, guest login, signup, or restoration.
- Engine write support remains an explicit allowlist. Unsupported collections
  or update kinds fail before partial writes.
