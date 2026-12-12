# Engine coverage: what ChapChap's backend actually serves

`src/chapchap-engine` is a client-side XRPC surface: the app talks to
`app.bsky.*` / `com.atproto.*` exactly as it always has, and `ChapChapSession`
answers those calls from Supabase (`src/chapchap-engine/data.ts`) instead of
bluesky's AppView. Anything it does not answer returns
`501 MethodNotImplemented` and logs one warning per method.

That 501 is a build-time statement, not a runtime wish: every surface whose
methods are missing is **hidden** in this build through
`CHAPCHAP_DEFERRED_FEATURES_OFF` (`src/lib/chapchap-surfaces.ts`), and no screen
shows a "not available yet" placeholder. This document is the map: what is
implemented, what backs it, and what a future round has to add.

## 1. The core loop

Sign up / sign in → school feed → text or image post → like, reply, follow →
view and edit my profile → notifications → search people in my school → sign out.

| Step | XRPC call | Engine | Backed by |
| --- | --- | --- | --- |
| Sign up / in | `createAuthRouter` (`/auth/v1/*` via supabase-js) | yes | Supabase GoTrue |
| Home feed | `app.bsky.feed.getTimeline` | yes | `chapchap_posts` joined to `chapchap_profiles`, scoped to the caller's network |
| School feed (Explore) | `app.bsky.feed.getTimeline` | yes | same timeline, from the top |
| Compose text | `com.atproto.repo.createRecord` (`app.bsky.feed.post`) | yes | `chapchap_posts` (`record` keeps text, facets, reply refs, image embeds) |
| Compose images | `com.atproto.repo.uploadBlob` + image embed | yes | `chapchap_blobs`; rendered back as `app.bsky.embed.images#view`. Body normalisation (Blob/view/stream/string) lives in `blob-body.ts` |
| Like / unlike | `createRecord` / `deleteRecord` (`app.bsky.feed.like`) | yes | `chapchap_post_likes`, counters maintained by trigger |
| Repost / unrepost | `createRecord` / `deleteRecord` (`app.bsky.feed.repost`) | yes | `chapchap_post_reposts`, counters by trigger |
| Reply | `createRecord` with `reply` | yes | `chapchap_posts.root_id` / `reply_to_id`, reply count by trigger |
| Follow / unfollow | `createRecord` / `deleteRecord` (`app.bsky.graph.follow`) | yes | `chapchap_follows` |
| Thread view | `app.bsky.feed.getPostThread` | yes | `chapchap_posts` |
| Who liked / reposted | `app.bsky.feed.getLikes`, `getRepostedBy` | yes | `chapchap_post_likes`, `chapchap_post_reposts` |
| Profile view | `app.bsky.actor.getProfile`, `getProfiles` | yes | detailed profile views, school labels, avatar/banner blobs, and RLS-scoped counts |
| Profile tabs (Posts / Replies / Media) | `app.bsky.feed.getAuthorFeed` | yes | `chapchap_posts`, filtered by the lexicon's `filter` value; the actor may be a handle **or** a did, which is what every tab passes |
| Profile tab (Likes) | `app.bsky.feed.getActorLikes` | yes | `chapchap_post_likes` joined to `chapchap_posts`, network-scoped, newest like first |
| Followers / following lists | `app.bsky.graph.getFollowers`, `getFollows` | yes | `chapchap_follows` |
| Edit profile | `com.atproto.repo.getRecord` / `putRecord` (`app.bsky.actor.profile`) | yes | `chapchap_profiles.display_name` / `description` / `avatar_path` / `banner_path` |
| Notifications | `app.bsky.notification.listNotifications`, `getUnreadCount`, `updateSeen` | yes | `chapchap_notifications` |
| Search people in my school | `app.bsky.actor.searchActors`, `searchActorsTypeahead` | yes | `chapchap_profiles`, filtered to the caller's `school_id` |
| Sign out | `logout` (session layer) | yes | client only |
| Preferences | `app.bsky.actor.getPreferences` / `putPreferences` | yes | `chapchap_preferences` |

Media is served inline: `chapchap_blobs` rows are turned into `data:` URLs
(`blobDataUrl`) because there is no Supabase Storage bucket in this project and
this round had no credentials to create one. PostgREST serialises `bytea` as a
hex string, so `byteaToBase64` converts it (no `Buffer` — Hermes has none).

**Migration path to Storage.** Create a private `chapchap-media` bucket, write
`<owner>/<sha256>.<ext>` objects on upload, store the object path in the same
`chapchap_blobs.path` column, and serve short-lived signed URLs from a server
function keyed to the same `read_network_blob` rule. `blobUrlsByPath` is the one
place that would change; views already carry `{thumb, fullsize}` from there.

## 1a. The blob upload contract

`com.atproto.repo.uploadBlob` takes a `*/*` payload, so what arrives as
`init.body` depends on the caller and the platform, and the engine has to accept
all of it. Requests are normalised in `src/chapchap-engine/blob-body.ts`:

| Body shape | Where it comes from | Handling |
| --- | --- | --- |
| `Blob` / `File` | `src/lib/api/upload-blob.ts` passes one; this is the composer and Edit Profile path | `blob.arrayBuffer()`, else `FileReader.readAsArrayBuffer` (React Native's Blob historically has neither the former nor a backing ArrayBuffer) |
| any `ArrayBuffer.isView` | React Native `fetch` passes views | copied from `byteOffset`..`byteOffset + byteLength` - **not** the whole backing buffer |
| `ArrayBuffer` (incl. cross-realm, `SharedArrayBuffer`) | direct callers, workers | wrapped |
| `ReadableStream<Uint8Array>` | streaming callers (`lex-client` allows it) | drained to completion, capped at the size limit |
| `string` | text blobs (e.g. captions) | UTF-8 encoded |

Shape detection is structural (`ArrayBuffer.isView`, `Symbol.toStringTag`) rather
than `instanceof`, because a typed array created in another realm fails
`instanceof`.

Two rules the helper enforces so a bad upload is a message rather than a crash:

- **Empty or unknown bodies are a 400 `InvalidRequest`** with a message naming
  what was wrong. This is what a photo upload used to hit: the helper handed the
  session a `Blob`, the session accepted only `ArrayBuffer`/`Uint8Array`/`string`,
  and every image came back `400 "Blob body required"`.
- **More than `MAX_BLOB_BYTES` (20 MB) is refused by name.** Bytes are
  base64-encoded into a Postgres `bytea` column; encoding is chunked
  (`bytesToBase64`) so a multi-megabyte array is never spread into one call.

The content type comes from the header when it is specific. When it is missing
or generic (`application/octet-stream`, `*/*`, empty), it is sniffed from the
first bytes - JPEG, PNG, WebP, or GIF - because the engine rebuilds the image as
a `data:` URL from that string and a wrong type renders as nothing.

## 1b. The author feed and the profile tabs

Every profile tab is one `getAuthorFeed` call whose descriptor is built from the
account's **did**, not its handle:

```text
author|${profile.did}|posts_and_author_threads   Posts
author|${profile.did}|posts_and_replies_only    Replies
author|${profile.did}|posts_with_media          Media
likes|${profile.did}                             Likes -> getActorLikes
```

Two things used to break this, and both looked like "the tab is empty" rather
than like an error:

1. **The actor was only matched by handle.** `getAuthorFeed` queried
   `handle=eq.${actor}`, so a did matched nothing and the method threw
   `Actor not found`. `getProfile` resolves handle *or* did, which is why the
   header rendered correctly while every tab below it stayed empty. Actor
   resolution now goes through `profileForIdentifier`, the same rule the rest of
   the engine uses.
2. **Three of the six lexicon filters were not implemented.**
   `posts_with_media`, `posts_and_author_threads` and `posts_with_video` fell
   through to the unfiltered query. The first two are now applied - by the
   record for media, by `root_id` for author threads - and `posts_with_video` is
   an explicit empty page for a build with no video upload path.

The two embed-based filters are applied after the read, so the read is widened
(`limit × 4`, capped at 200) and walked with the cursor until the requested page
fills or the author's posts run out. That is what keeps the Media tab from
returning a page of non-media posts and looking permanently empty. The cursor is
the `created_at` of the oldest row returned, and is omitted when the source is
exhausted so a caller does not page through an empty tail forever.

`getActorLikes` reads the like rows newest-first, then the posts they point at,
then their authors. A post the viewer's RLS will not return drops out of the
feed rather than rendering as a hole, which keeps the Likes tab consistent with
what every other read shows.

## 1c. A signed-in user must never be told to sign in

The profile screen's full-screen "Sign in to continue" (with Retry) came from
three separate places, each of which is now closed:

**Cold start ran data queries against the logged-out client.** `getInitialState`
installs the *public* bundle and only then resumes the stored account, so for the
first moments of launch an account is persisted while `appviewClient` is still
the public one. That client answers every data nsid with
`401 AuthenticationRequired` by design. Queries that fired in that window put the
error on screen, and Retry worked because by then the session existed.
`SessionStateContext` now carries `isSessionReady`, and the profile, profiles and
post-feed queries gate `enabled` on it, so they run once - against the real
session. With nothing stored the flag is true from the first render, so a genuine
browse is unaffected.

**Every 401 was read as "the access token expired".** `isExpiredTokenResponse`
returned true for any 401. PostgREST also answers 401 for an RLS refusal and for a
policy that evaluates `auth.uid()` to null, and those are not expiries: treating
them as such rotated the refresh token and, when the rotation was rejected too,
destroyed a live session. Only the JWT/schema-cache codes count now
(`PGRST301`/`302`/`303`, `bad_jwt`, `session_not_found`, `JWTExpired`, plus the
historical text forms).

**Nothing retried after a refresh.** `supabaseFetch` now retries the original
request once with the token the refresh produced, and only reports
`ExpiredToken` when *that* also comes back expired. Refresh itself was already
single-flight; a test pins it so parallel profile reads cannot invalidate each
other's token.

Chat prefetches were the fourth contributor, and are the reason this could appear
on a non-chat screen. `chat.bsky.convo.getConvoAvailability` is called by the
profile header's message button, and `chat.bsky.actor.getStatus` by the chat
screens' shared hook. Both are now gated on
`isChapchapSurfaceEnabled('messages')` as well as `hasSession`, so while messages
are a deferred surface they are silent no-ops instead of requests that can fail.
`useUnreadCountsQuery` already worked this way.

## 2. Implemented methods (complete list)

Authenticated XRPC, implemented in `data.ts` and routed in
`ChapChapSession.fetchHandler`:

`app.bsky.actor.getProfile`, `getProfiles`, `searchActors`,
`searchActorsTypeahead`, `getPreferences`, `putPreferences`;
`app.bsky.feed.getTimeline`, `getFeed`, `getAuthorFeed`, `getActorLikes`,
`getPosts`,
`getPostThread`, `getLikes`, `getRepostedBy`, `getFeedGenerators`;
`app.bsky.graph.getFollows`, `getFollowers`;
`app.bsky.notification.listNotifications`, `getUnreadCount`, `updateSeen`,
`getPreferences`, `putPreferencesV2`, `listActivitySubscriptions`,
`putActivitySubscription`; `chat.bsky.notification.getPreferences`,
`putPreferences`;
`com.atproto.repo.createRecord`, `putRecord`, `deleteRecord`, `applyWrites`,
`getRecord`, `uploadBlob`;
`app.chapchap.schools.listSchools` (school picker).

Auth: `createAuthRouter` owns `/auth/v1/*` (sign up with a school access code,
sign in, refresh, sign out, anonymous sign-in for guests).

Record collections accepted: `app.bsky.feed.post`, `app.bsky.feed.like`,
`app.bsky.feed.repost`, `app.bsky.graph.follow`, `app.bsky.actor.profile`.

## 3. Deliberately not implemented (hidden in this build)

| Area | Missing methods | Hidden by |
| --- | --- | --- |
| Direct messages | whole `chat.bsky.*` namespace | `messages` surface: bottom bar tab, desktop Chat item, navigation gate |
| Feed marketplace | `app.bsky.unspecced.getPopularFeedGenerators`, `getFeedGenerator`, saved feeds UI | `feeds` surface: desktop Feeds item, composer topic chips |
| Lists | `app.bsky.graph.getList*`, list CRUD | `lists` surface: desktop Lists item, "add to list" menu items |
| Starter packs | `app.bsky.graph.getStarterPack*` | `starterPacks` surface |
| Verification | `app.bsky.graph.verification.*` | `verification` surface |
| Video | `app.bsky.video.*`, `app.bsky.embed.video` | `video` surface; `assertPostSupported` refuses a video draft |
| GIF | animated-video path | `gif` surface; `assertPostSupported` refuses a GIF draft |
| Live | `app.bsky.actor.status` live items | `live` surface |
| Trending widget | `app.bsky.unspecced.getTrendingTopics`, `getTrendingPosts` | `trending` surface: home feed interstitials |
| Bookmarks | client-side saved posts, `app.bsky.bookmark.*` | `bookmarks` surface: post menu item, desktop Saved item |
| Drafts | local storage only | `drafts` surface: composer drafts button |
| Atmosphere screen | personal-data server API | `atmosphere` surface: desktop item |
| Post search | `app.bsky.feed.searchPosts` | Search tab is a people search instead |
| Reply settings / embed controls | `app.bsky.feed.threadgate` / `postgate` records | `replySettings` surface; `assertPostSupported` refuses non-default gates |
| Quote posts, galleries, record links | `app.bsky.embed.record`, `app.bsky.embed.gallery` | `assertPostSupported` refuses the draft with an explanation |

## 4. Database

| Migration | What it does |
| --- | --- |
| `001`–`009` | base schema, RLS, school/network scoping, invites |
| `010`–`012` | handle uniqueness, universal access code, signup trigger |
| `013_chapchap_core_loop.sql` | column grants so the engine can insert posts; trigger-maintained like/repost/reply counters; `chapchap_profiles.description` + `avatar_path`; a network-scoped blob read policy |
| `016_chapchap_signup_feedback.sql` | access-code expiry/status contract and distinct signup error codes for duplicate email versus username |
| `017_chapchap_direct_chat.sql` | direct-chat tables and RPCs (hidden behind the `messages` surface) |
| `018_chapchap_notification_preferences.sql` | `chapchap_notification_preferences`, one row per profile, RLS `profile_id = auth.uid()`; backs the notification settings screen |

Migration `013` fixed four root causes:

1. `chapchap_posts` inserts were denied for `authenticated` because the engine
   writes `id`, `text`, `record`, `created_at` beyond `001`'s column grants.
2. Like/repost/reply counters were written by the client, had no grant, and were
   wrong under concurrency — they are now maintained by `after insert/delete`
   triggers and are not client-writable.
3. `chapchap_profiles` had no `description` or `avatar_path` column, so a profile
   edit had nowhere to land.
4. `read_own_blob` (008) made uploaded media visible to the uploader only, so
   nobody could see anyone else's avatar or post image.

`013` is not idempotent for policies (it does not `drop policy if exists` before
`create policy`); it is written to be applied once, in order, like the rest.

### Applying 013 to the live project

The branch that added `013` had no route to the live database: this sandbox
cannot reach `*.supabase.co`, and the connected Supabase account does not list
the ChapChap project. `013` was therefore verified against a **fresh Postgres**
(the repo's PGlite harness, `node scripts/supabase-verify.mjs`, 38/38 checks
including the new `supabase/tests/009_core_loop.test.mjs`), not applied live.

Apply it once, before testing the build, with either:

```bash
supabase link --project-ref <project-ref>
supabase db push          # applies supabase/migrations/013_chapchap_core_loop.sql
```

or by pasting `supabase/migrations/013_chapchap_core_loop.sql` into the SQL
editor. Until it is applied, post inserts are rejected by the column grants and
the feed stays empty — that is the exact symptom of the missing migration, not a
client bug.

## 5. Tests

- `src/chapchap-engine/core-loop.test.ts` — school-scoped search, profile record
  read/write, avatar upload → stored path, image post → `images#view`, follow
  lists, like/repost lists, blob helpers. 19 tests.
- `src/chapchap-engine/blob-body.test.ts` — every accepted upload body shape,
  `byteOffset`/`byteLength` handling, the `FileReader` fallback, the size limit,
  and content-type sniffing. 22 tests.
- `src/chapchap-engine/upload-blob-e2e.test.ts` — the real `fetchHandler` end to
  end from a `Blob`: bytes land in `chapchap_blobs`, the post is created with an
  `images` embed and reads back as `app.bsky.embed.images#view`; avatar uploads
  from Edit Profile take the same path. 6 tests.
- `src/chapchap-engine/notification-preferences.test.ts` — defaults, the partial
  update merge, chat shapes, and the guest read-only case.
- `src/chapchap-engine/profile-tabs.test.ts` — the profile tabs through the real
  `fetchHandler`: did-vs-handle actors, each of the six `filter` values, cursor
  paging without repeats, `getActorLikes` for own and other actors, and counts
  coming from the database. 12 tests.
- `src/chapchap-engine/session-resilience.test.ts` — retry-after-refresh, an RLS
  401 *not* destroying the session, a transient refresh failure staying
  recoverable, and single-flight refresh under concurrency. 4 tests.
- `src/chapchap-engine/data.test.ts` — pre-existing coverage of posts, likes,
  reposts, follows, preferences, guests.
- `src/lib/api/post-support.test.ts` — which composer drafts the engine accepts.

Manual verification of the whole loop: `docs/qa-checklist.md`.
