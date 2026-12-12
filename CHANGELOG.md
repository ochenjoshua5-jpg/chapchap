# Changelog

Every entry names the root cause, not the symptom. The symptom is what a tester
reports; the root cause is what makes it come back.

## Core loop hardening (this branch)

### The feed showed the same post twice

`createRecord` inserted posts with `?on_conflict=id` but without
`Prefer: resolution=merge-duplicates`. PostgREST only merges on conflict when
that header is present; without it the statement is a plain INSERT that raises
`23505`. So a retried create either failed or — if the first request had landed
and only its response was lost — left a second row. The same defect was on likes,
reposts and follows. All four now send the header, and
`019_chapchap_core_loop_idempotent.sql` adds the unique indexes the conflict
targets need.

### Unfollow always showed "An issue occurred, please try again"

`@bsky/sdk`'s `deleteFollow` builds the record URI from the **followed** user's
DID, so it sends `repo: at://<followed>/…`. `deleteRecord` rejected any `repo`
that was not the caller's own, so unfollow could never succeed. The repo string
does not authorise the write — every branch filters on the caller's own id — so
the guard now applies only to the chat-declaration branch, where `repo` really is
the identity.

### The composer and post-follow screens fired an unimplemented endpoint

`app.bsky.graph.getSuggestedFollowsByActor` fell through to the engine's 501
branch. `request-log.ts` now records every served XRPC so the audit is a log
rather than a guess, and `core-screens.test.ts` drives ten surfaces and asserts
zero failing calls. Implemented: `getSuggestedFollowsByActor`,
`getKnownFollowers`, `getRelationships`, `getQuotes`, `getSuggestions`,
`getSuggestedUsers`, `getSuggestedUsersForExplore`, `getSuggestedUsersSkeleton`,
`unspecced.getConfig`, `notification.registerPush`/`unregisterPush`. `getMutes`
and `getSuggestedFeeds` answer with the lexicon's empty shape, because mutes are
client-side and this build has no feed generators.

### `013` could not be re-applied, so a half-applied project could not be repaired

`013`'s `create policy read_network_blob` had no `drop policy if exists`, and its
two `add constraint` lines were unguarded, so a second run aborted the whole
transaction. `019_chapchap_core_loop_idempotent.sql` contains everything `013`
does and converges from any prior state; `supabase/apply-all-core-loop.sql` is the
one-paste path with a PASS/FAIL row per check. `013` is left untouched because it
may already be in a live migration history.

### Deferred entry points were still on screen

There was a flag (`CHAPCHAP_DEFERRED_FEATURES_OFF`) and a registry
(`chapchap-surfaces.ts`), but several render sites never consulted them: the
bookmark icon on post action rows, the `Save draft?` sheet, the `Videos` and
`Feeds` profile tabs, "Discover new custom feeds" at the end of the feed, the
`Feeds ✨` home tab, and the Saved Posts drawer item. Each is now gated, the
composer cancels straight to discard, and `scripts/check-chapchap-surface-gates.mjs`
(run by `pnpm lint`) fails with the file and line if a gate goes missing.
`Bookmarks`, `Feeds` and `SavedFeeds` are also `gateDeferredFeature`-wrapped, so a
deep link lands on not-found instead of an empty screen.

### Sign-in state was queried with the logged-out client on cold start

`getInitialState` installs the public bundle before resuming the stored account,
so a signed-in user's first render could hit `401 AuthenticationRequired` and see
"Oops! Sign in to continue". Profile, profiles and post-feed queries now gate on
`isSessionReady`.

### Image uploads rejected `Blob` bodies

The upload path accepted only `ArrayBuffer`, `Uint8Array` and `string`, so the
composer's `Blob` got `400 Blob body required`. The `Uint8Array` branch also
ignored `byteOffset`/`byteLength`. The contract now lives in `blob-body.ts`.

### Profile tabs were empty for a user who had posts

The profile feed read was scoped by membership rather than by the profile's own
id, so a profile with two memberships could duplicate or drop rows. Reads are
single-table and deduplicated by id, and the counters are trigger-owned.
