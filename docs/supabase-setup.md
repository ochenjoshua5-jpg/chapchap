# Supabase setup for ChapChap

This guide covers the Supabase-backed application in this repository. The app uses Supabase Auth and the PostgREST API; ChapChap-specific schema, signup functions, and row-level security (RLS) are defined by the SQL migrations in `supabase/migrations/`.

> **Client-key safety:** The mobile/web app must use only the project URL and a public **anon** (legacy JWT) or **publishable** key. Never put a Supabase `service_role` key, secret API key, database password, or other server credential in an `EXPO_PUBLIC_*` variable, `.env.local`, app config, or a client build. Client keys are not authorization by themselves: the database relies on RLS. Keep any administrative credential server-side and out of this app repository.

## 1. Create a Supabase project

1. Sign in to the Supabase Dashboard and create a project in an organization you control.
2. Choose a strong database password and store it in a password manager. **The app does not need the database password.**
3. Wait for the project to finish provisioning. For first-time setup, use a disposable development project rather than production.

## 2. Find the client configuration

In the project Dashboard, open **Project Settings → API** (the dashboard may label this **API Keys**):

- Copy the **Project URL**. It has the form `https://<project-ref>.supabase.co`.
- Copy either the legacy **anon/public** key or the newer **publishable** key. Do not copy a `service_role` or secret key.

This app's custom Supabase request/auth clients read the variables below directly; no server key is needed in the client:

- `EXPO_PUBLIC_SUPABASE_URL`
- `EXPO_PUBLIC_SUPABASE_ANON_KEY` — despite the variable's historical name, this accepts the client-safe anon/public key or publishable key.

There are no other required `EXPO_PUBLIC_CHAPCHAP_*` variables: `EXPO_PUBLIC_CHAPCHAP_PROXY_DID` defaults to `did:web:chapchap.app`. Other public environment entries in `.env.example` are optional telemetry, release metadata, or development overrides, not Supabase credentials required for Supabase initialization.

## 3. Configure the local app

From the repository root:

```sh
cp .env.example .env.local
```

Replace the two Supabase placeholders in `.env.local` with values from your own project. Do not commit `.env.local`. The example values in `.env.example` are deliberately non-functional placeholders.

The project declares Node `>=24.22.1` and pnpm `12.16.1` in `package.json`/`pnpm-lock.yaml`. Install and start using the repository's package scripts:

```sh
corepack pnpm install
corepack pnpm start
```

`start` runs Expo with the dev client. The app checks both required Supabase values during development and reports the missing variable names with instructions to configure `.env.local`. Some additional auth paths also validate configuration when their client is created. Restart Expo after changing environment values.

## 4. Apply the database migrations and RLS

This checkout contains these migrations, and **does not contain `supabase/config.toml` or a Supabase CLI migration setup**. Do not use `supabase start`, `supabase db reset`, or `supabase db push` based on this repository alone. For a new project, use the Dashboard SQL Editor:

1. Open **SQL Editor → New query**.
2. Open each listed file from `supabase/migrations/` in the repository, paste its full contents, and run it in numeric order. Confirm each finishes successfully before proceeding.
3. Review the SQL and project before applying to any shared or production database; migrations modify auth triggers, tables, grants, and policies.

Apply, in order:

1. `001_chapchap.sql` — ChapChap tables, signup/enrollment functions, initial grants and RLS policies, and school catalog rows.
2. `002_chapchap_post_counters.sql` — database-maintained post counters.
3. `003_chapchap_signup.sql` — signup validation and profile-creation triggers.
4. `004_chapchap_feed_records.sql` — post record fields, preferences, and `chapchap_blobs` byte storage with RLS.
5. `005_chapchap_notifications_writes.sql` — authenticated notification-write policy.
6. `006_chapchap_reports_review.sql` — initial reports-review view (hardened by migration 007 below).
7. `007_chapchap_report_authorization.sql` — trusted school-scoped reviewer memberships, report/review RLS, private notes, assignment checks, and a security-invoker review view.
8. `008_chapchap_blob_owner_rls.sql` — owner-scoped access to the Postgres blob table; no bucket or public URL is created.
9. `009_chapchap_guest_access.sql` — read-only guest browsing: grants, redemption, the initial network-scoped guest policies, RESTRICTIVE no-write policies and a `chapchap_enroll` guard. Migration 024 narrows grants with a school to that school; only grants with no school retain network-wide scope. Grants expire 7 days after redemption.
10. `010_chapchap_code_attempts.sql` — guess protection for access codes: `chapchap_code_attempts` holds one row per wrong code, and `chapchap_guest_redeem` / `chapchap_enroll` are replaced (same arguments) so a session with five failures in 15 minutes is refused with `Too many attempts. Wait 15 minutes.` until the window passes. A successful code clears the count. Rejected codes are reported as *no rows* rather than an exception: PostgREST runs one RPC per transaction, so an error would roll back the failure row the call just wrote.
11. `011_chapchap_code_attempts_answer.sql` — the same limit, told to the student on time: `chapchap_guest_redeem` now returns `granted` / `locked` with the grant's school, network and expiry, so the fifth wrong code — the one that uses up the budget — is answered with the lockout instead of `not accepted`. The threshold, the 15-minute window and the clearing on success are unchanged; `chapchap_enroll` keeps 010's shape until a client calls it.

Guest browsing also needs **Authentication → Providers/Settings → Allow anonymous sign-ins** enabled in the Supabase project. The client creates the anonymous user with an empty `POST /auth/v1/signup` (what `supabase.auth.signInAnonymously` does) and then redeems a school access code through `chapchap_guest_redeem`; if anonymous sign-ins are off, the app tells the visitor guest access is unavailable instead of failing silently. Guests never get a `chapchap_profiles` row: their reads are scoped by the migration 009 policies, their handle is displayed as `Guest`, and every write is refused by the RESTRICTIVE policies (the engine also returns `403 ReadOnlyGuest` before any write leaves the device).

### Shared access-code retirement

Migration 012 introduced a shared code for early testing. It is retired:
migration 022 disables it, clears its stored hash, and revokes existing guest
grants. New signups and guest sessions must use the selected school's
individual code. Migration 012 remains in history; do not re-enable the shared
code. For school-code rotation, follow [`docs/ops/rotate-school-codes.md`](ops/rotate-school-codes.md).

The later security migrations are also part of the required chain:

- `023_official_notice_authorization.sql` restricts announcement inserts and
  updates to authors whose profile role is `teacher` or `admin`.
- `024_guest_school_scope.sql` limits a school-specific guest grant to that
  school in RLS and exposes a self-scope helper for client-side query filters;
  network-only grants continue to cover their network.
- `025_owner_blob_cleanup.sql` permits owners to delete their own blobs and
  provides a reference-aware cleanup RPC that retains blobs used by any post,
  avatar, or banner.

### School access codes

Access codes are school-specific PINs, stored as `sha256(lowercase(code))`. The app normalises each code in `normalizeAccessCode` (`trim().toLowerCase()`) before sending it; the database independently applies the same rule in `chapchap_normalize_code` (migration 012). The student-facing messages for an incorrect code, a code for another school, an expired code, an empty field, and the attempt lockout live in `src/lib/accessCode.ts`. Expiry is opt-in: provision a code hash and its timestamp together, for example by setting `invite_code_expires_at` on `chapchap_schools`; leaving it `NULL` means the code has no scheduled expiry. Never expose the hashes or an admin credential to the app.

Guessing is limited per session by migrations 010 and 011: each failure is recorded, the fifth is answered `Too many attempts. Wait 15 minutes, then try again.`, and the session stays locked out of `chapchap_guest_redeem` and `chapchap_enroll` for the rest of the 15-minute window, even with the right code; a success resets the count. Migration 016 keeps wrong-code, expired-code, and wrong-school outcomes distinct in the RPC answer while still returning normally so the attempt survives. The guest form keeps one anonymous user for repeated attempts (`pendingGuest` in `src/chapchap-engine/auth-client.ts`) precisely so the budget is spent rather than reset — every attempt has to count against the same identity, or the limit is unreachable from the UI. That is only the first layer. **Anonymous users are cheap to create**, and nothing stops a script from minting a new one per guess, so the second layer is Supabase's own per-IP anonymous sign-in limit under **Authentication → Rate Limits** (and its signup/email limits for the account path), which must be left at a sane value: together with the 7-day grant and the code length, that is what makes bulk guessing impractical. Neither layer replaces provisioning long, random per-school codes.

RLS is enabled and policies/grants are created by these migrations. Do not disable RLS to make the client work. In particular, the school invite-code hash is not publicly readable. The initial school rows have no invite-code hash; an authorized administrator must provision an invite code through a trusted server-side/admin process before new-user enrollment will succeed. Never expose the admin credential or invite-code hash to the app. `scripts/seed-dev.mjs` is a privileged **development-only** seeder requiring `SUPABASE_SERVICE_KEY` in the shell; it bypasses RLS, creates sample admin users, and prints generated passwords. Only consider it against a confirmed disposable development project, and do not put its service key in any `EXPO_PUBLIC_*` variable or client `.env` file.

### Storage

The migrations do **not** create any Supabase Storage bucket, `storage.objects` policy, public URL, or signed-URL endpoint. `004_chapchap_feed_records.sql` creates the Postgres table `public.chapchap_blobs`; migrations 008 and 025 enforce owner-only read/insert/delete access. Authenticated users still cannot update blobs. Post deletion uses `chapchap_delete_unreferenced_blob`, which retains a blob while any post, avatar, or banner references it. Do not expose these bytes through public or long-lived signed URLs. This is a table-RLS audit, not a live Supabase or CDN/storage audit.

## 5. Run database tests

The SQL tests are under `supabase/tests/`. They use PGlite and are isolated tests, not a live Supabase integration test. `@electric-sql/pglite` is declared as a development dependency. Run the complete disposable database suite and migration verification with:

```sh
pnpm supabase:verify
```

`supabase/tests/rls.sql` contains transactional RLS checks; `run-rls.test.mjs` provisions simulated roles/auth function and runs those checks. `014_official_notices.test.mjs` covers student/teacher notice writes; `015_guest_school_scope.test.mjs` proves school A guests cannot see school B profiles/posts while network-only grants remain network-scoped; `016_blob_owner_cleanup.test.mjs` covers owner-only deletion and retention while any post/avatar/banner reference remains; `017_disable_shared_code.test.mjs` proves the old shared-code switch and grants are revoked while school-specific signup and guest redemption still work. The entire suite is disposable PGlite database coverage, not live Supabase Auth/PostgREST integration. It does not validate a deployed project's grants, API configuration, or operations. Never point test runs at production credentials.

## 6. Verify authentication

1. Confirm the app starts with your project URL and client-safe key and that there is no missing-configuration error.
2. Ensure migrations 001–006 completed and that the project has an administrator-provisioned school invite-code hash.
3. Use a development school and invite code to sign up, or use an existing test account. ChapChap signup requires a valid school code; the seeded school rows alone are not sufficient.
4. Sign in with the test account and verify the authenticated app can load its profile/school data. Sign out and sign in again to verify the stored session refresh path.
5. If signup or reads fail, inspect the Supabase Auth/API logs and the returned error. Do not solve policy errors by switching the client to a service-role key or disabling RLS.

## 7. Build an installable Android APK

The `Build Android APK` GitHub Actions workflow (`.github/workflows/build-android-apk.yml`)
produces an installable release APK and uploads it as the `chapchap-android-apk`
artifact. It does **not** read `.env.local` (CI runners only see this repository),
so the two Supabase values must be available to the workflow. Add them under
**Settings → Secrets and variables → Actions**, either as repository secrets or
as repository variables:

- `EXPO_PUBLIC_SUPABASE_URL`
- `EXPO_PUBLIC_SUPABASE_ANON_KEY`

The workflow fails before building when either is missing, because `EXPO_PUBLIC_*`
values are inlined into the JavaScript bundle at build time: an APK built without
them cannot construct its initial session state.

## Common configuration errors

- **App opens and stays on the splash screen:** the installed APK was built
  without the Supabase values, so the app throws while building its initial
  session bundle and the native splash screen is never hidden. Rebuild after
  adding the two repository secrets or variables described in section 7. Since
  the startup error boundary was added, a current build instead shows a
  "This build is missing its backend configuration" screen with the missing
  variable names; that is the same build-time problem.
- **Missing-variable error:** `.env.local` is absent, misspelled, or Expo was not restarted. Set both required values.
- **Invalid URL / failed network request:** copy the Project URL exactly, including `https://`; do not use a dashboard URL or database connection string.
- **401 / invalid API key:** use the project's anon/public or publishable client key, not a secret/service-role key from another project.
- **403 / row-level-security error:** verify migrations ran in order and the signed-in user is enrolled. Do not grant broad access or disable RLS as a workaround.
- **Signup says school/code is invalid:** confirm that the school has an invite-code hash provisioned through an authorized server-side process and that the correct code is being used.
- **Migration rerun errors:** inspect which migrations already applied and reconcile deliberately; do not blindly rerun SQL that creates objects without `IF NOT EXISTS`.
- **No local Supabase CLI config:** expected for this checkout; migrations are currently applied through the Dashboard SQL Editor unless a CLI configuration is added in a future change.
