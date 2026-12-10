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
- Accounts need a **school access code**. The project's universal code is set by
  the operator (see `docs/supabase.md`); a school's own code works too.

Record the build stamp shown in **Settings → About** at the top of the run and
note it with the result, so a failure can be tied to a commit.

## 0. Preconditions

- [ ] Migration `013_chapchap_core_loop.sql` is applied (`pnpm supabase:verify`
      passes, 36/36).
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

- [ ] Bottom bar: Home, Search, Notifications, Profile. No Messages tab.
- [ ] Desktop: no Chat, Feeds, Lists, Saved or Atmosphere items in the left nav.
- [ ] Composer: no drafts button, no reply-settings control.
- [ ] Post menu: no "Add to saved posts".
- [ ] Settings: no verification entry point.
- [ ] Visiting a removed route directly by URL (web) shows a plain not-found
      page, not a promise that a feature is coming and not a crash.

## 12. Sign out (final)

- [ ] Sign out. Home is the signed-out state; no screen keeps showing your data.
- [ ] Kill and reopen the app: still signed out, no stale feed in memory.

## Automated checks that back this up

```bash
pnpm typecheck                 # no new errors over the recorded baseline
pnpm lint                      # must pass
npx jest src/chapchap-engine src/lib/api/post-support.test.ts --forceExit
```

Engine coverage and the trade-offs (inline media, which methods return 501) are
documented in `docs/engine-coverage.md`.
