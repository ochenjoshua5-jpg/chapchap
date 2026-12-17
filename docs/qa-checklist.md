# QA checklist: the core loop

Every step below is a manual check of the shipped build. Run it against a
`preview` APK or the web build pointed at the configured Supabase project, on a
phone, with at least **two accounts in the same school** (one of them a second
device or a browser profile, so you can see the other side of likes, replies and
follows).

Two things that make the run reproducible:

- The per-project **anonymous sign-in rate limit** is per IP. If guest browsing
  starts failing, that is the limit, not a code change — wait or use another
  network.
- Accounts and guest sessions require the selected school's individual access code. Ask the school owner for a current code.

Record the build stamp shown in **Settings → About** at the top of the run and
note it with the result, so a failure can be tied to a commit.

## 0. Preconditions

- [ ] Apply the complete migration chain through `025_owner_blob_cleanup.sql` before deploying the matching client
      in order and confirm the restrictive `read_published_blob` policy exists.
      `supabase/apply-all-core-loop.sql` only repairs/verifies 019; it does not
      install or verify 020. Follow `docs/engine-coverage.md` §4 and run the
      database verification suite against the exact revision being released.
      Also verify school-scoped guest reads, announcement-author restrictions,
      and owner-only reference-aware blob deletion (migrations 022–025).
- [ ] The build stamp in Settings → About matches the commit you meant to test.
- [ ] Two accounts exist in the same school: **A** (you) and **B** (a peer).

## 1. Sign up

- [ ] Launch signed out. The Home tab shows a signed-out state, not an error.
- [ ] Choose "Create account". Pick your school from the school list; the
      access-code field accepts the code for that school.
- [ ] Enter an email, a handle and a password. Submit.
- [ ] You land in the app signed in, on Home, with an empty school feed and the
      empty-state copy ("No posts yet…").
- [ ] The handle you chose now appears on your profile, as `handle.school.tld`.
- [ ] Repeat with account B on the second device.

## 2. Sign in / sign out

- [ ] Sign out from Settings. The app returns to the signed-out state.
- [ ] Sign back in with account A's email and password. You return to Home.
- [ ] Force-quit and reopen the app: you are still signed in and Home loads.
- [ ] (Guests) From the signed-out state, browse without an account: the feed
      loads and every write action asks you to sign in instead of failing.

## 3. Home feed

- [ ] Home shows your school's posts, newest first.
- [ ] A post by account B appears on account A's Home without a manual refresh
      (pull to refresh once and confirm it is there).
- [ ] No trending-topics block, no suggested-accounts block, and no
      "Discover" content appears anywhere in Home.
- [ ] Tapping a post opens the thread screen.

## 4. Compose — text

- [ ] Tap the compose button. The composer opens with the cursor in the text
      field.
- [ ] Type a post and tap Post. The button shows a publishing state, then closes.
- [ ] The post appears at the top of Home, attributed to you, with its text.
- [ ] The character counter counts down correctly and blocks an over-long post.

## 5. Compose — images

- [ ] Tap the image button; the picker offers **photos only** (no video, no GIF).
- [ ] Pick one photo. It shows a preview with a remove control.
- [ ] Add alt text, then Post.
- [ ] The post appears with the image rendered (not a grey box, not a broken
      icon) and the alt text is present for a screen reader.
- [ ] Sign in as account B and confirm the same image is visible there — this is
      the blob read policy working across accounts.
- [ ] Try to attach a second media type after images: the picker is limited to
      images and no video/GIF option is offered.
- [ ] If a video is already attached from an old draft (or by a deep link), Post
      shows a clear "Video isn't supported yet" message and writes nothing.

## 6. Like, reply, repost

- [ ] As A, like B's post. The heart fills and the count goes up by one.
- [ ] Tap the heart again: it empties and the count returns.
- [ ] As B, open Notifications: A's like appears, with A's handle and avatar.
- [ ] Tap the like count on a post: the list of people who liked it opens (no
      error screen).
- [ ] As A, reply to B's post. The reply appears under the post in the thread.
- [ ] As B, Notifications shows the reply; tapping it opens the thread.
- [ ] Repost B's post: the repost count goes up; tap the count to see the list.
- [ ] Delete your own reply from the thread menu: it disappears and B's reply
      count drops.

## 7. Follow

- [ ] Open B's profile from a post. Tap Follow: the button becomes Following and
      the follower count on B's profile increases.
- [ ] On B, the following count on A's profile increases, and B's notifications
      record the follow.
- [ ] Tap A's follower count, then following count: both lists open with the
      right people, and each row has a working follow button.
- [ ] Unfollow: counts return on both sides.

## 8. Profile view and edit

- [ ] Open your own profile. Display name, handle, bio, avatar, counts and posts
      are what you expect.
- [ ] Tap Edit profile. Change the display name, the bio, and the avatar.
- [ ] Save. The profile header updates immediately, without a restart.
- [ ] Open the profile from B's device: the same display name, bio and avatar
      appear (avatar is the uploaded image, not a placeholder).
- [ ] Clear the bio and save: the field empties and stays empty after a reload.

## 9. Notifications

- [ ] The notifications tab lists likes, replies and follows with actor and
      target post.
- [ ] The unread badge on the tab matches the unseen count.
- [ ] Opening the tab marks them seen and the badge clears.
- [ ] Pull to refresh picks up a new notification created while the tab is open.

## 10. Explore and people search

- [ ] Home tab → Search/Explore. The screen shows "People to follow" (people at
      your school you do not follow) and "Latest at your school".
- [ ] Follow someone from the suggestions: the row updates to Following and the
      person leaves the suggestions after a refresh.
- [ ] Type a peer's display name in the search box: they appear in the results.
- [ ] Type a name that does not exist: the results say nobody in your school
      matches (no error, no blank screen).
- [ ] Search a name from another school: they do **not** appear (search is scoped
      to your school).
- [ ] Confirm no "This feature is not available yet" text appears on this screen.

## 11. Deferred surfaces are hidden

The gate is `isChapchapSurfaceEnabled()` in `src/lib/chapchap-surfaces.ts`,
driven by `CHAPCHAP_DEFERRED_FEATURES_OFF`, which every build profile in
`eas.json` pins to `true`. Check each entry point by eye; the mechanical check is
`pnpm lint` (`scripts/check-chapchap-surface-gates.mjs`) and
`src/lib/chapchap-surfaces.test.ts`.

- [ ] Bottom bar: Home, Search, Notifications, Profile. No Messages tab.
- [ ] Desktop/drawer: no Chat, Feeds, Lists, Saved or Atmosphere items.
- [ ] **Bookmark icon is absent from every post action row** (feed, thread,
      profile). The row must reflow so the share button sits flush right — no
      empty gap where the bookmark used to be.
- [ ] **Composer cancel never shows "Save draft?"**. Type text, press cancel:
      the composer closes immediately. If the text is over the limit, a
      `Discard post?` confirmation may appear (that is an unsaved-data warning,
      not an offer to save).
- [ ] **No "Save draft?" sheet from the composer's own draft button** — the
      button is not rendered at all.
- [ ] **Profile shows Posts, Replies, Media, Likes — no Videos, no Feeds tab.**
      Own profile and someone else's; the tab strip must not leave a gap, and
      swiping between the remaining tabs must land on the right page.
- [ ] **End of feed shows "Find accounts to follow" only.** The
      "You can also discover new Custom Feeds" heading and its
      "Discover new custom feeds" button are gone, with no dangling spacing
      above the divider.
- [ ] **Home header has no "Feeds ✨" tab** next to Following/Discover.
- [ ] Settings: no verification entry point.
- [ ] Composer "Labels" control: **still present** while an image or link is
      attached — the engine stores it in the post record and it round-trips, so
      it is a working core-loop control, not a deferred one.
- [ ] Deep links: on web open `/bookmarks`, `/feeds` and `/saved-feeds`
      directly. Each shows the plain **"We couldn't find that page"** not-found
      state — not an empty list, not a spinner, not a promise a feature is
      coming, and not a crash.

## 12. Sign out (final)

- [ ] Sign out. Home is the signed-out state; no screen keeps showing your data.
- [ ] Kill and reopen the app: still signed out, no stale feed in memory.

## 12. The full core loop, one pass

Run the whole loop in order in a fresh install. Each row is one action, what you
must see, and the error that must never appear. **A run fails if any forbidden
string appears anywhere, even once.**

| # | Action | Expected result | Must never appear |
| --- | --- | --- | --- |
| 1 | Sign up with a valid school code | Lands on the school feed, signed in, avatar-less profile placeholder is fine | `Oops! Sign in to continue` |
| 2 | Sign out, sign back in | Same feed, same posts, no re-onboarding | `Oops! Sign in to continue`, `Wrong email or password` on correct credentials |
| 3 | Open the **school feed** (Discover) | Posts from your school, newest first; a peer's post is visible | `An issue occurred, please try again`, `Not found` |
| 4 | Post **text** | Appears at the top of the feed and at the top of your profile's Posts tab; like/repost/reply counts all `0` | `An issue occurred, please try again`, duplicate of the same post |
| 5 | Post an **image** (gallery pick, add alt text) | Upload completes, the image renders in the composer preview and in the feed after posting; tapping it opens it full size | `Blob body required`, `An issue occurred, please try again` |
| 6 | **Like** the peer's post | Heart fills; count goes `n` → `n+1` immediately and stays after pull-to-refresh | `An issue occurred, please try again` |
| 7 | **Repost** the peer's post | Repost icon fills; count increases and survives refresh | `An issue occurred, please try again` |
| 8 | **Reply** to the peer's post | Reply appears under the post and in your profile's Replies tab; the parent's reply count increases | `An issue occurred, please try again` |
| 9 | **Follow** the peer | Button flips to Following; the peer's posts appear in Following; the peer gets a follow notification | `An issue occurred, please try again` |
| 10 | **Unfollow** the peer | Button flips back to Follow, the peer leaves Following, and **no error toast appears** | `An issue occurred, please try again`, `Cannot write to another repository` |
| 11 | Own profile → **Posts** | Every post you made, each exactly once — never the same post twice | `0 posts` on a profile that has posts, duplicate post |
| 12 | Own profile → **Replies** | Your reply, attributed to the post it answered | empty tab with no explanation |
| 13 | Own profile → **Media** | Only the image post; the text post is absent | skeleton rows that never resolve |
| 14 | Own profile → **Likes** | The post you liked in step 6 | empty tab with no explanation |
| 15 | **Edit profile**: change display name + bio, upload an avatar | Save succeeds, every screen showing you updates: header, feed author line, post detail | `Blob body required`, `An issue occurred, please try again` |
| 16 | **Notifications** | Your peer's like/repost/reply/follow all appear, newest first; unread badge clears after opening | `An issue occurred, please try again` |
| 17 | **People search**: type the peer's name | The peer appears; someone from another school does not | `An issue occurred, please try again` |
| 18 | Scroll to the **end of the school feed** | "You've reached the end of your feed!" with **Find accounts to follow** only; no second page of nothing, no toast | `An issue occurred, please try again`, infinite spinner |
| 19 | **Sign out** | Signed-out Home; reopening the app stays signed out | any of your data still visible |

The four strings that must never appear, and what each one means:

| String | What it actually indicates |
| --- | --- |
| `Oops! Sign in to continue` **while signed in** | a screen read the logged-out client during cold start, or the session was dropped — see `docs/engine-coverage.md` §1c |
| `Blob body required` | the upload path rejected the body shape — the composer's `Blob` was not accepted |
| `An issue occurred, please try again` **on a core screen** | the call reached the engine's unimplemented/500 branch; the screen's nsid is named in the XRPC log (`EXPO_PUBLIC_CHAPCHAP_XRPC_LOG=1`) |
| `0 posts` **on a profile that has posts** | a feed query returned empty for an actor that has rows — usually a missing migration or an actor-id mismatch |

## Automated checks that back this up

```bash
pnpm typecheck                 # no new errors over the recorded baseline
pnpm lint                      # includes the deferred-surface gate check
npx jest                       # whole suite, including the core-screens audit
PGLITE_MODULE=... node scripts/supabase-verify.mjs   # migrations + 019 matrix
```

What each one covers:

- `pnpm lint` → `scripts/check-chapchap-surface-gates.mjs` fails if any component
  outside `chapchap-surfaces.ts` renders a deferred entry point without its gate.
- `src/chapchap-engine/core-screens.test.ts` drives Home, Explore, Search,
  Notifications, Profile, Thread, Composer, the suggestion lists and the
  post-detail lists through the real `fetchHandler` and asserts **zero** failing
  calls, so an unimplemented endpoint fails the suite with its nsid.
- `supabase-verify` applies every migration in order, then applies `019` from
  four starting states (fresh, from `012`, from `013`, twice) and asserts the
  same end state each time.

Engine coverage and the trade-offs (inline media, which methods return 501) are
documented in `docs/engine-coverage.md`.
