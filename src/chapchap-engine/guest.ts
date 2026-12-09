/**
 * Guest (anonymous) session vocabulary.
 *
 * A guest is a GoTrue anonymous user with no `chapchap_profiles` row. Migration
 * 009 gives it read-only access to one school network through
 * `chapchap_guest_redeem`, and refuses every write. These constants keep the
 * handle and the student-facing wording in one place, so the engine, the
 * session layer and the UI cannot drift apart.
 */

/** Display handle for guest sessions; they are not enrolled anywhere. */
export const GUEST_HANDLE = 'Guest'

/** Shown when a guest reaches a write surface the database refuses for guests. */
export const GUEST_READ_ONLY_MESSAGE =
  'Guests can only browse. Create an account to post, like and follow.'

/*
 * Access-code wording is not guest-specific: signup, guest redemption and the
 * existing-account errors all show `ACCESS_CODE_REJECTED_MESSAGE` from
 * `src/lib/accessCode.ts`, which is also the only place a code may be trimmed or
 * lowercased.
 */
