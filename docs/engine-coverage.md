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
`searchActorsTypeahead`, `getPreferences`, `putPreferences`, `getSuggestions`;
`app.bsky.unspecced.getSuggestedUsers`, `getSuggestedUsersForExplore`,
`getSuggestedUsersSkeleton`;
`app.bsky.feed.getTimeline`, `getFeed`, `getAuthorFeed`, `getActorLikes`,
`getPosts`, `getQuotes`, `getSuggestedFeeds`,
`getPostThread`, `getLikes`, `getRepostedBy`, `getFeedGenerators`;
`app.bsky.graph.getFollows`, `getFollowers`, `getSuggestedFollowsByActor`,
`getKnownFollowers`, `getRelationships`, `getMutes`;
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

## 2a. Every core screen's calls must succeed

A UI-facing XRPC that reaches the end of `fetchHandler` unhandled used to answer
`501 Not Implemented`, and the caller surfaced it as the generic "An issue
occurred, please try again" toast. Two of those were visible in normal use:
`app.bsky.graph.getSuggestedFollowsByActor` (fired from the composer and after a
follow) and the unfollow itself, which failed for a different reason — see below.

`src/chapchap-engine/request-log.ts` records `{nsid, status, error, unimplemented}`
for every XRPC the engine serves, so the audit is a real log rather than a guess.
It is enabled by `EXPO_PUBLIC_CHAPCHAP_XRPC_LOG=1` or automatically outside
production, and keeps a bounded (500-entry) buffer. `failingXrpcCalls()` returns
everything that was not 2xx, except `app.bsky.ageassurance.*` (not a core
surface).

`src/chapchap-engine/core-screens.test.ts` drives Home, Explore, Search,
Notifications, Profile, Thread, Composer, plus the suggestion lists and the
post-detail lists, through the real `fetchHandler` against a fake PostgREST, and
asserts **zero** failing calls. It is the regression guard: adding a screen that
fires an unimplemented endpoint fails the suite with the nsid named.

Endpoints added to satisfy it, all implemented in `data.ts`:

| endpoint | answer |
| --- | --- |
| `app.bsky.graph.getSuggestedFollowsByActor` | school-scoped suggestions that exclude self, blocks and accounts already followed |
| `app.bsky.graph.getKnownFollowers` | my follows ∩ the subject's followers |
| `app.bsky.graph.getRelationships` | `#relationship` / `#notFoundActor` union per requested actor |
| `app.bsky.graph.getMutes` | `{mutes: []}` — mutes are client-side, so an empty list is the honest answer |
| `app.bsky.feed.getQuotes` | posts whose `quote_id` is the subject post |
| `app.bsky.actor.getSuggestions` | the school pool, unfollowed only |
| `app.bsky.unspecced.getSuggestedUsers`, `getSuggestedUsersForExplore` | the school pool, optionally filtered by category |
| `app.bsky.unspecced.getSuggestedUsersSkeleton` | the same pool as dids |
| `app.bsky.feed.getSuggestedFeeds` | `{feeds: []}` — this build has no feed generators |

### The unfollow toast

`@bsky/sdk`'s `deleteFollow` builds the record URI from the **followed** user's
did and sends `{repo: at://<followed did>/…}`. `deleteRecord` rejected any `repo`
that was not the caller's own did or handle, so unfollow could never succeed — it
threw "Cannot write to another repository" and the screen showed the generic
toast.

The repo string is not what authorises the write: every `deleteRecord` branch
filters on the caller's own id (`follower_id`, `actor_id`, `author_id`), so a
mismatched repo matches nothing. The guard now only applies to the one branch
where `repo` *is* the identity — `app.bsky.chat.declaration`. `fetchHandler` also
translates that error into a proper XRPC error instead of a 500.

## 2b. Deferred entry points are gated, not just hidden

Hiding a surface from navigation only removes the *button*. A deferred control
that is still rendered looks fine in review and fails when a user presses it:
an empty screen, or an error toast for an endpoint this backend does not
implement. Every entry point is therefore gated at its render site with
`isChapchapSurfaceEnabled('<surface>')` from `src/lib/chapchap-surfaces.ts`,
driven by `CHAPCHAP_DEFERRED_FEATURES_OFF`.

The flag is `process.env.EXPO_PUBLIC_CHAPCHAP_DEFERRED_FEATURES_OFF !== 'false'`,
so it is **on by default**, and every shippable profile in `eas.json`
(`development`, `e2e`, `preview`, `production`, `testflight`,
`testflight-android`) now pins it to `true` explicitly so it cannot drift.
`src/lib/chapchap-surfaces.test.ts` resolves each profile through its `extends`
chain and fails if any of them resolves false.

Entry points that were still visible and are now gated:

| Entry point | Where | Surface |
| --- | --- | --- |
| bookmark icon on post action rows | `components/PostControls/index.tsx` | `bookmarks` |
| Saved Posts item in the drawer | `view/shell/Drawer.tsx` | `bookmarks` |
| `Save draft?` / `Save changes?` sheet | `view/com/composer/Composer.tsx` | `drafts` |
| draft button in the composer top bar | `view/com/composer/Composer.tsx` | `drafts` |
| `Videos` tab on profiles | `view/screens/Profile.tsx` | `video` |
| `Feeds` tab on profiles | `view/screens/Profile.tsx` | `feeds` |
| "Discover new custom feeds" (end of feed) | `view/com/posts/FollowingEndOfFeed.tsx` | `feeds` |
| same, empty following feed | `view/com/posts/FollowingEmptyState.tsx` | `feeds` |
| `Feeds ✨` tab in the home header | `view/com/home/HomeHeader.tsx` | `feeds` |

Two of these needed a behaviour change, not just a `&&`:

- **Composer cancel.** With drafts off, cancelling closes the composer directly.
  The sheet offered a save the engine could not honour, so it never opens. The
  over-limit `Discard post?` confirmation still appears — that is a real
  unsaved-data warning rather than an offer to save.
- **Bookmarks in the drawer.** The menu item is gone, and the post action row is
  `justify_end`, so the share button takes the freed space instead of leaving a
  gap.

The composer **Labels** control stays: labels are stored in the post record
(`app.bsky.feed.post#labels`) and `postView` spreads the stored record, so they
round-trip. It fails the "data isn't stored by the engine" test, so it is a
working core-loop control and gating it would remove working behaviour.

### Deep links

Removing a button does not remove the route: a stale link, an old bookmark or a
hand-typed URL still navigates. The `Bookmarks`, `Feeds` and `SavedFeeds` screens
are wrapped in `gateDeferredFeature(...)`, so while the flag is on they render
the plain "We couldn't find that page" not-found state instead of mounting and
fetching endpoints with no backend. `src/components/UnsupportedFeature.test.tsx`
covers the wrapper for every deferred surface.

### The guard

`scripts/check-chapchap-surface-gates.mjs` runs as part of `pnpm lint` and fails
with the file, line and surface for any render site that is missing its gate. A
render site passes when the gate appears on the line, in the enclosing JSX
expression (`{gate && <Button/>}`), or in the block that owns it
(`if (gate) { ... }`). Its rules name a marker and a surface, and the exempt
paths are only the registry, the not-found screen, generated Lingui catalogs,
and the internals of a deferred feature (where the gate belongs at the entry
point, not on every internal line).

## 2c. Remaining 501 fall-throughs, and why each is safe

Every nsid a core screen can reach is enumerated and exercised in
`src/chapchap-engine/core-screens.test.ts` (ten surfaces, including the calls a
signed-in client fires on its own at launch). The remaining 501s are listed here
so a new one cannot be added by accident without this table changing.

| nsid | why 501 is correct | what happens on screen |
| --- | --- | --- |
| `app.bsky.notification.registerPush` / `unregisterPush` | **implemented** — accepted and forgotten; there is no push service | nothing; the client stops retrying |
| `app.bsky.unspecced.getConfig` | **implemented** — trends/live/topics are `false`, `checkEmailConfirmed` `false` | nothing |
| `app.bsky.unspecced.getTrendingTopics`, `getTrends` | trending is a deferred surface; its entry points are gated | not reachable |
| `app.bsky.labeler.getServices` | labelers are a deferred surface | not reachable |
| `com.atproto.moderation.createReport` | reporting needs a moderation queue this backend does not have; the report dialog is gated | not reachable |
| `com.atproto.repo.listRecords` | the engine has no generic record log; every read is a domain method | not reachable from a core screen |
| `app.bsky.bookmark.*` | deferred surface, gated and route-gated | not-found page |
| `app.bsky.draft.*` | deferred surface, gated | not reachable |
| `app.bsky.graph.getLists*`, `app.bsky.feed.getActorFeeds`, `getStarterPacksWithMembership`, `contact.*`, `unspecced.getAtmosphere*`, `unspecced.getOnboardingSuggested*`, `unspecced.getSuggestedOnboardingUsers` | deferred surfaces (lists, feeds marketplace, starter packs, contacts, Atmosphere, onboarding) | not reachable |

`com.atproto.identity.resolveHandle` and `com.atproto.server.getSession` are not
in this table: they never reach the data layer. `ChapChapSession.fetchHandler`
routes them to the auth router (`#auth`) before the engine's switch, which is why
an unauthenticated call answers **401**, not 501.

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
| `010`–`012` | handle uniqueness, historical shared-code support (disabled by 022), signup trigger |
| `013_chapchap_core_loop.sql` | column grants so the engine can insert posts; trigger-maintained like/repost/reply counters; `chapchap_profiles.description` + `avatar_path`; a network-scoped blob read policy |
| `016_chapchap_signup_feedback.sql` | access-code expiry/status contract and distinct signup error codes for duplicate email versus username |
| `017_chapchap_direct_chat.sql` | direct-chat tables and RPCs (hidden behind the `messages` surface) |
| `018_chapchap_notification_preferences.sql` | `chapchap_notification_preferences`, one row per profile, RLS `profile_id = auth.uid()`; backs the notification settings screen |
| `019_chapchap_core_loop_idempotent.sql` | **what `013` does, applied idempotently** — the only core-loop migration you need to run; also adds the unique indexes that make a retried write an upsert instead of a second row |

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

### `019` supersedes `013`, and why

`013` could only be applied to a project that had never seen it. Three
statements made a second run abort:

* `create policy read_network_blob` had **no** `drop policy if exists`, so
  re-running hit `policy "read_network_blob" for table "chapchap_blobs" already
  exists` and rolled back the whole migration;
* the two `alter table … add constraint` lines (description and display-name
  length) are likewise unguarded;
* consequently `013` could not be used to *repair* a project where it had
  half-applied — which is exactly when you need to re-run it.

`019_chapchap_core_loop_idempotent.sql` is a standalone replacement: it contains
everything `013` does and is written to converge from any prior state —
`create or replace function`, `drop trigger if exists`, `add column if not
exists`, grants that are safe to re-apply, every `create policy` preceded by
`drop policy if exists`, and each `add constraint` guarded by a `pg_constraint`
lookup. Running it twice, on `012`, on a partial `013`, or where `013` ran fully
all end in the same state.

It also drops the delta-based counter functions from `002`
(`chapchap_adjust_reaction_count`, `chapchap_adjust_reply_count`) after replacing
their triggers, so a project that applied `002` but not `013` cannot double-count
through two sets of triggers.

**Do not edit `013` in place** — it may already be in a live migration history,
and a changed checksum breaks `supabase db push`. Leave it and apply `019`.

### Applying the core loop to the live project

Two supported routes. Both are safe to repeat.

**Route 1 — CLI (whole migration chain):**

```bash
supabase link --project-ref <project-ref>
supabase db push
```

`db push` applies every file in `supabase/migrations` in order, so a project at
`012` runs `013` too. That is fine: `013` succeeds when it has never run, and
`019` then converges on top of it. Continue through `020`; 019 alone does not protect unpublished blobs.

**Route 2 — SQL editor (single paste, what to use on an existing project):**

Open the SQL editor, paste the whole of

```
supabase/apply-all-core-loop.sql
```

and run it. That file is only the `019` repair migration followed by a read-only
verification block; it does **not** install or verify migration 020. Apply the
full migration chain including `020_published_blob_visibility.sql` separately
before relying on media privacy. A PASS here alone is not a privacy check. The verification returns **one row per check** with
`status` = `PASS` or `FAIL`:

| check | passes when |
| --- | --- |
| posts: insert grants for engine columns | all 10 columns granted to `authenticated` |
| profiles: description + avatar_path columns | 2/2 present |
| profiles: update grants | 3/3 granted |
| blobs: read_network_blob policy | 1/1 present |
| counters: recount triggers | 3/3 present |
| counters: recount functions | 3/3 present |
| profiles: length check constraints | 2/2 present |
| writes: idempotent upsert indexes | 3/3 present |
| counters: no drift against rows | every counter equals its row count |
| posts: no duplicate ids | no post id appears twice |

Nothing in the verification block writes, so it can be re-run alone at any time
to confirm the database is healthy.

If any check says `FAIL`, the migration did not fully apply — re-run the file.
Until the migration is applied, post inserts are rejected by the column grants
and the feed stays empty: that is the symptom of the missing migration, not a
client bug.

**Status of the live project.** As of this branch the connected Supabase account
lists one project (`fatumahs-closet`, inactive) and it is a different app; there
is no ChapChap project to apply to. The migration is therefore verified against
Postgres itself — the PGlite harness applies every migration in order and then
runs `019` from four starting states (fresh, from `012`, from `013`, and twice) —
rather than against a live database. Re-check `list_projects` before assuming it
has been applied somewhere.

### Idempotent writes

A post, like, repost or follow insert names its conflict target
(`?on_conflict=id`, `?on_conflict=actor_id,post_id`, …). PostgREST only merges on
conflict when the request also sends `Prefer: resolution=merge-duplicates`;
without it the statement is a plain INSERT that raises `23505` on a repeat. The
engine used to omit the header, so a retried `createRecord` failed instead of
upserting — and, if the first request had landed but its response was lost, the
retry could leave a second row behind.

Every core write now sends the header, and `019` adds the unique indexes
(`chapchap_follows_follower_followed_key`,
`chapchap_post_likes_actor_post_key`,
`chapchap_post_reposts_actor_post_key`) that back the conflict targets. The
`id` in a post insert is the client's rkey (or a uuid generated once per call),
so retrying the *same* record rewrites that row rather than inserting another.

`supabase/tests/012_core_loop_idempotent.test.mjs` proves this end to end: it
applies `019` twice, inserts a text post and an image post with the engine's
exact payload, re-sends the same post, and asserts one row, correct counters and
a classmate-readable image.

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
- `src/chapchap-engine/core-screens.test.ts` — the XRPC audit: Home, Explore,
  Search, Notifications, Profile, Thread, Composer, suggestions and post details
  are driven through the real `fetchHandler`, and **no call may fail**. Adding a
  screen that fires an unimplemented endpoint fails here with the nsid named.
- `src/chapchap-engine/duplicate-post.test.ts` — a post by a profile with **two
  memberships** appears once in its own profile and once in the school feed; a
  retried `createRecord` with the same rkey leaves one row; a lost response and a
  retry still leave one row; every post insert sends
  `Prefer: resolution=merge-duplicates`. 5 tests.
- `src/chapchap-engine/reactions.test.ts` — follow, unfollow, like, repost each
  succeed through the real `fetchHandler`, are idempotent when repeated, and the
  unfollow uses the `@bsky/sdk` shape (`repo` = the *followed* user's did) that
  used to fail every time. 5 tests.
- `src/chapchap-engine/pagination.test.ts` — an exhausted feed returns an empty
  page and **no cursor**; paging past the end returns empty rather than an error;
  a full page carries a cursor. 3 tests.
- `supabase/tests/012_core_loop_idempotent.test.mjs` — `019` applies twice, a
  student inserts a text post and an image post with the engine's exact payload,
  a retried insert does not duplicate, counters follow likes/reposts/replies, and
  a classmate in the same network can read the image.
- `src/chapchap-engine/data.test.ts` — pre-existing coverage of posts, likes,
  reposts, follows, preferences, guests.
- `src/lib/api/post-support.test.ts` — which composer drafts the engine accepts.

Manual verification of the whole loop: `docs/qa-checklist.md`.

### Video remains disabled (profile/media follow-up)

Video remains hidden through the existing `video` surface gate and `assertPostSupported` still rejects video records. There is no `chapchap-media` private Storage bucket, direct Storage upload, server-enforced size/duration/MIME validation, thumbnail pipeline, signed playback URL, or lexicon-validated video record/view implementation in this build. In particular, a client-only duration check would not enforce a 60-second server limit. No video migration or live video smoke step has been added; enabling the entry points before these pieces and their real-Storage/RLS integration tests exist would half-ship the feature.

### Existing blob visibility correction

Migration 020 adds a restrictive SELECT policy on top of 019: owners can read their own uploads; other authenticated users can read a blob only through an RLS-visible owner profile avatar/banner or an RLS-visible post by that owner referencing its digest. This survives reapplication of 019. The image path supports the engine-generated CIDv1 raw SHA-256 and legacy SHA-256 URN forms; other CID encodings require a compatibility review. PGlite and real PostgreSQL tests exercise these rules. Real PostgREST, production migration state, legacy-data compatibility, performance at scale and native image rendering remain unverified. Apply all migrations in order, including 020; deploying source alone does not protect an existing database.

### Direct-message retry rollout

Apply the full migration chain through `021_chat_send_idempotency.sql` **before** shipping this client. The updated client requires the new RPCs and will not send against an older database; it deliberately does not fall back to non-idempotent writes. New clients reuse a random per-message key for the original send and batch retries, and the database records the committed result atomically. Legacy clients keep using the old RPCs and do not gain duplicate protection. Receipts persist with the conversation and user; operational retention and database growth need monitoring.

Pending sends remain in memory and can be lost on app restart. Malformed acknowledgements stop the queue with an unrecoverable failure rather than silently discarding messages. PostgreSQL and PGlite contract checks are not live PostgREST, mobile-device, offline-persistence, or concurrent-request testing. Deploying code alone does not apply the migration; live deployment and verification are still required.
