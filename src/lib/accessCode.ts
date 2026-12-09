/**
 * ChapChap school access codes.
 *
 * Codes are short PINs such as `123abc`, stored server-side as
 * `sha256(lowercase(code))` (see migration 001's signup trigger and
 * `chapchap_guest_redeem` in migration 009). Nothing on the server trims or
 * case-folds what the app sends, so every code must be normalised exactly once,
 * at the edge, before it is put on the wire.
 *
 * This module is the only place allowed to do that. It deliberately has no
 * imports so both the engine (node-side tests) and the UI can use it.
 */

/**
 * Canonical form of a user-typed access code: surrounding whitespace removed,
 * lowercased. Empty or whitespace-only input becomes the empty string, which
 * callers treat as "no code entered".
 */
export function normalizeAccessCode(raw: string): string {
  return raw.trim().toLowerCase()
}

/** Shown when the school does not recognise the code the visitor typed. */
export const ACCESS_CODE_REJECTED_MESSAGE =
  'That school access code was not accepted. Check it and try again.'

/** Shown when the field was submitted without a code. */
export const ACCESS_CODE_REQUIRED_MESSAGE = 'Enter your school access code.'

/**
 * Shown when the database has locked this session out for guessing. The server
 * raises `Too many attempts. Wait 15 minutes.` from `chapchap_guest_redeem` and
 * `chapchap_enroll` (migration 010); this is the student-facing restatement of
 * it, so the raw Postgres text never reaches the screen.
 */
export const ACCESS_CODE_LOCKED_MESSAGE =
  'Too many attempts. Wait 15 minutes, then try again.'

/**
 * The one universal trial code.
 *
 * It is accepted for every school — including schools added later — by
 * `chapchap_code_accepted` (migration 012), which stores it in
 * `chapchap_access_config` and nowhere else. The app knows the value for two
 * reasons only: to recognise it when the server has not been migrated yet (it
 * falls back to a read-only trial session, see `signInAsGuest`), and to keep the
 * wording on screen honest. Nothing is granted from this constant alone.
 */
export const UNIVERSAL_ACCESS_CODE = '123abc'

/**
 * Whether the visitor typed the universal code. Compared after the same
 * normalisation every other path uses, so `123ABC` and `" 123abc "` match.
 */
export function isUniversalAccessCode(raw: string): boolean {
  return normalizeAccessCode(raw) === UNIVERSAL_ACCESS_CODE
}

/**
 * Shown when someone tries to create an account with the universal code on a
 * backend that has not been migrated to 012 yet: the code browses, but a real
 * account still needs the school's own code.
 */
export const ACCESS_CODE_TRIAL_ONLY_MESSAGE =
  'The trial code works for browsing. To create an account, use your school’s own access code.'
