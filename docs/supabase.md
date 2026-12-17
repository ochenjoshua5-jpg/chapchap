# Supabase: database, auth settings and how to prove them

The app talks to Supabase directly (Auth for sign-in, PostgREST for everything
else), so the database *is* the backend. This document covers what has to be
true in the project for a student to get past the sign-in screen, how to apply
and verify the migrations, and how to prove the whole chain.

- Project ref: `ttvlxrordwzsfuekxtpm` (`https://ttvlxrordwzsfuekxtpm.supabase.co`)
- App configuration: `EXPO_PUBLIC_SUPABASE_URL` and
  `EXPO_PUBLIC_SUPABASE_ANON_KEY`; the client refuses to start without them
  (`src/lib/supabaseConfig.ts`). The publishable/anon key is safe to ship; the
  **service role key is not** and is used only from a shell, never in the app.

## 1. Migrations

`supabase/migrations/` is the schema, applied in filename order:

| File | What it adds |
| ---- | ------------ |
| `001_chapchap.sql` | tables, RLS policies, `chapchap_enroll`, `chapchap_my_network` |
| `002_chapchap_post_counters.sql` | like/repost/reply counters |
| `003_chapchap_signup.sql` | `chapchap_validate_signup` (before insert) and `chapchap_finish_signup` (after insert) on `auth.users` |
| `004_chapchap_feed_records.sql` | feed read records |
| `005_chapchap_notifications_writes.sql` | notification writes |
| `006_chapchap_reports_review.sql` | report review |
| `007_chapchap_report_authorization.sql` | who may file and read reports |
| `008_chapchap_blob_owner_rls.sql` | media ownership |
| `009_chapchap_guest_access.sql` | guest sessions, `chapchap_guest_redeem` |
| `010_chapchap_code_attempts.sql` | per-account attempt lockout |
| `011_chapchap_code_attempts_answer.sql` | lockout answer path |
| `012_chapchap_universal_access_code.sql` | historical shared-code support; disabled by migration 022 |
| `016_chapchap_signup_feedback.sql` | explicit code expiry/status outcomes and stable signup error codes for duplicate usernames |
| `017_chapchap_direct_chat.sql`–`021_chat_send_idempotency.sql` | school-scoped direct chat, notification preferences, idempotent feed writes, published-blob visibility, and chat send idempotency |
| `022_disable_universal_access.sql` | disables the historical shared code, clears its hash, and revokes existing guest grants |
| `023_official_notice_authorization.sql` | limits announcement inserts and updates to teacher/admin authors |
| `024_guest_school_scope.sql` | enforces school-level guest grants, preserving network-only grants |
| `025_owner_blob_cleanup.sql` | owner-only blob deletion and a reference-aware cleanup RPC |

Apply a new file with the Supabase CLI:

```bash
supabase link --project-ref ttvlxrordwzsfuekxtpm
supabase db push          # applies anything not yet in the migration history
```

or paste the file into the dashboard's SQL editor and run it once. Both are
acceptable; what is **not** acceptable is editing a migration that has already
been applied (`001`–`009` are frozen — change behaviour with a new file that
replaces the function, as `012` does for `chapchap_code_accepted`).

### Verify the schema on a fresh database, without any credentials

`scripts/supabase-verify.mjs` boots an empty Postgres in WASM (PGlite), installs
the two Supabase pieces the migrations assume (`auth.users`, `auth.uid()`, the
`anon` and `authenticated` roles), applies **every** migration in order, then
runs the SQL suite:

```bash
pnpm supabase:verify

# in a sandbox where PGlite lives outside the repo
PGLITE_MODULE=/path/to/@electric-sql/pglite/dist/index.js node scripts/supabase-verify.mjs
```

It checks, in this order:

1. 001→025 apply cleanly, in order, on an empty database (a failure reports the
   file's position in the order and the Postgres error).
2. A user inserted with `chapchap_signup: 'v1'` metadata gets a
   `chapchap_profiles` row, with `handle = username + school suffix`, role
   `student`, and the raw access code stripped from `auth_user_meta_data`.
3. A wrong access code is refused — no user row at all.
4. That new user, as `authenticated` with their JWT subject set, reads **their
   own** profile under RLS, and reads nothing else in another network.
5. `supabase/checks/repair-profile.sql` repairs a stranded account, is
   re-runnable, and the repaired user can then read their own profile.
6. Every `supabase/tests/*.test.mjs` file passes.

## 2. Auth settings that matter (dashboard → Authentication)

| Setting | Required value | Why |
| ------- | -------------- | --- |
| **Email provider** | enabled | sign-up and sign-in both use email + password |
| **Confirm email** | **off** (`mailer_autoconfirm: true`) | students have no inbox at signup; with it on, signup returns no session and the app would have to hold a "check your email" screen forever |
| **Allow anonymous sign-ins** | **on** | "Continue as guest" creates an anonymous Supabase session (`009_chapchap_guest_access.sql`). With it off, guests get `Anonymous sign-ins are disabled` |
| **Allow new users to sign up** | on | required for both of the above |
| **Site URL** | `https://chapchapapp.vercel.app` | only used for redirects, which the native app does not use |
| **Redirect URLs** | `https://chapchapapp.vercel.app/**`, `https://chapchap-web.vercel.app/**`, `chapchap:///intent/password-recovery`, `http://localhost:8081/**` | web reset returns to the app origin that requested it; native reset uses the explicit ChapChap intent callback |
| **JWT expiry** | 3600 s (default) | the client refreshes on launch and on 401 |
| **Refresh token rotation** | on | every refresh issues a new refresh token; the smoke test asserts the access token changes |

Rate limits matter and are easy to trip:

- Anonymous sign-ins are limited **per IP** (30/hour by default). A whole school
  behind one NAT shares that IP, so an assembly hall full of "continue as guest"
  taps can exhaust it. Raise it deliberately only after considering the shared-IP exposure; guest access always uses an anonymous session.
- Email sign-ups are limited per hour as well; the smoke test creates one
  throwaway account per run, which is well inside the default.
- Access-code guessing is locked out in the database itself
  (`chapchap_code_attempts`, migration 010), not by the dashboard.

The values above can be read back and set from a shell:

```bash
supabase projects api-keys --project-ref ttvlxrordwzsfuekxtpm   # publishable key
# dashboard → Authentication → Sign In / Providers, or:
npx supabase auth settings --project-ref ttvlxrordwzsfuekxtpm   # if the CLI version supports it
```

## 3. The signup contract

`src/chapchap-engine/auth-client.ts` sends exactly this on
`POST /auth/v1/signup`:

```json
{
  "email": "student@example.test",
  "password": "…",
  "data": {
    "chapchap_signup": "v1",
    "chapchap_school_id": "<uuid of the school>",
    "chapchap_username": "student",
    "chapchap_invite_code": "<SCHOOL_CODE>"
  }
}
```

`chapchap_validate_signup` (before insert) refuses the insert unless the code is
accepted for that school, the username matches `^[a-z0-9]([a-z0-9-]*[a-z0-9])?$`,
and the final handle fits; it then removes `chapchap_invite_code` from the
metadata so the code is never stored in `auth.users`.
`chapchap_finish_signup` (after insert) creates the profile:

```sql
insert into public.chapchap_profiles (id, school_id, handle, display_name)
values (new.id, school.id, username || school.handle_suffix, username);
```

If that insert does not happen, sign-in succeeds and the app shows **"Account is
not enrolled in a school"**, because every RLS policy in `001` begins at the
caller's profile. That message therefore means *backend*, not app: run
`supabase/checks/profile-audit.sql` first.

## 4. Prove auth end to end

```bash
EXPO_PUBLIC_SUPABASE_URL=https://ttvlxrordwzsfuekxtpm.supabase.co \
EXPO_PUBLIC_SUPABASE_ANON_KEY='sb_publishable_…' \
CHAPCHAP_SMOKE_EMAIL='student@example.test' \
CHAPCHAP_SMOKE_PASSWORD='…' \
node scripts/auth-smoke.mts
```

or, from a runner (recommended — it can reach `*.supabase.co`):

```bash
gh workflow run "Auth smoke test" --ref main
gh run watch "$(gh run list --workflow 'Auth smoke test' --limit 1 --json databaseId -q '.[0].databaseId')"
```

The stages, in order, and what each one proves:

| Stage | Call | Proves |
| ----- | ---- | ------ |
| `settings` | `GET /auth/v1/settings` | project reachable; prints the providers that are actually on. Fails when the email provider is off, anonymous sign-ins are off (guests cannot sign in), or email confirmation is on (signup returns no session) |
| `catalog` | `GET /rest/v1/chapchap_schools` | the `school_catalog` RLS policy lets anon read schools; the seed data exists |
| `signin` + `RLS: read own profile` + `refresh` + `signout` | password grant, `GET /rest/v1/chapchap_profiles?id=eq.<uid>`, refresh grant, `POST /auth/v1/logout` | the whole chain works for the configured account *(skipped unless `CHAPCHAP_SMOKE_EMAIL`/`PASSWORD` are set)*. The profile read must return exactly one row — that row is what the app needs to leave the "not enrolled" screen |
| `signup (school access code)` | `POST /auth/v1/signup` | requires `CHAPCHAP_SMOKE_SCHOOL_CODE` and proves the trigger, profile read, sign-in, refresh and sign-out using that school’s code |

Two things the stage names mean precisely:

- **Signed out** means the *refresh token* is refused afterwards. The access
  token stays valid until it expires — that is how JWTs work, and Supabase has
  no revocation list for them — so a smoke test that waited for it to fail
  would be testing a promise the backend never made.
- **The signup stage creates a real account.** That is intentional (it is the
  only way to prove the trigger from outside), which is why it is skippable
  with `CHAPCHAP_SMOKE_SKIP_SIGNUP=1`.

Exit code is 0 only if every stage that ran passed; `2` means the environment
was not configured. Nothing secret is printed: the script prints stage names and
messages, never keys, passwords or access codes.

Optional secrets: `CHAPCHAP_SMOKE_EMAIL`, `CHAPCHAP_SMOKE_PASSWORD`,
`CHAPCHAP_SMOKE_SCHOOL_CODE`; `CHAPCHAP_SMOKE_SKIP_SIGNUP=1` makes the run
read-only. Each run leaves one `chapchap-smoke+<id>@chapchap.test` account
behind (no admin key in CI to delete it); remove them from the dashboard when
they annoy you.

## 5. Accounts without a profile

```bash
psql "$SUPABASE_DB_URL" -f supabase/checks/profile-audit.sql
```

Read-only. Section 1 lists app-created accounts with no profile, section 2 gives
the counts, section 3 looks for orphaned profiles, section 4 reports one address
(edit it) with both the `auth.users` and the `chapchap_profiles` side.

To fix one, `supabase/checks/repair-profile.sql` — a script, not a migration,
because choosing a school and a username for a real person is a decision, not a
schema change:

```sql
select set_config('chapchap.repair_email', 'student@example.test', false);
select set_config('chapchap.repair_school', '<school uuid>', false);
select set_config('chapchap.repair_username', 'student', false);
-- then run the DO block from the file
```

It refuses to run without all three values, refuses an unknown email or school,
refuses a handle that already exists, and does nothing if the profile is already
there. `scripts/supabase-verify.mjs` exercises exactly this path (including the
re-run) on every run.

## 6. What could not be run from the agent sandbox

The sandbox for this change had no Supabase CLI, no `psql`, no `pg_ctl` and no
Docker, no service-role key, and no route to `*.supabase.co` (`SSL_ERROR_SYSCALL`
on connect). The Supabase connector authenticated successfully but only sees a
different account's project (`fatumahs-closet`), so it cannot read or write the
ChapChap project either.

Consequences, stated plainly:

- The current migration and SQL suite has been verified locally with PGlite
  (`pnpm supabase:verify`, 93/93 checks); that proves the disposable schema, not
  the live project's migration state.
- **Historical only:** the following earlier auth smoke report predates
  migration 022. It proves the then-current auth chain, not current shared-code
  behavior or the deployment state of migrations 022–025. The `Auth smoke test` workflow (run
  [48597760152](https://github.com/ochenjoshua5-jpg/chapchap/actions/runs/48597760152))
  passed 8/8 stages from a runner:

  ```
  PASS  settings — providers on: anonymous_users, email; email on, anonymous on, autoconfirm on
  PASS  catalog — 5 school(s), e.g. Naalya SS Namugongo
  PASS  signup (shared access code; before migration 022) — user created
  PASS  RLS: read own profile (new account) — handle smokemxhsmso7i73u.naalyass.ug
  PASS  signin (new account) — password grant returned a session
  PASS  refresh — rotated access token
  PASS  signout — refresh token revoked
  8/8 stages passed
  ```

  That historical run proved the pre-022 signup trigger and RLS path. It is not
  evidence for current access-code behavior or whether migrations 022–025 have
  been deployed.
- **Whether `ochenjosh@gmail.com` has a profile is unverified.** Run section 4 of
  `supabase/checks/profile-audit.sql`; if it has no profile row, run
  `repair-profile.sql`. `docs/release.md` covers getting the fixed build onto a
  phone afterwards.
