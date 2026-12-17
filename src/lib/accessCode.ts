/**
 * ChapChap school access codes.
 *
 * Codes are short PINs, stored server-side as
 * `sha256(lowercase(code))`. The client normalises before sending and the
 * database independently applies the same rule in
 * `chapchap_normalize_code` (migration 012), so direct API callers cannot
 * bypass it. This module is the shared client-side normalizer; it deliberately
 * has no imports so the engine and UI can both use it.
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
  'That access code is incorrect. Check it with your school and try again.'

/** Shown when the supplied code is valid but belongs to another school. */
export const ACCESS_CODE_WRONG_SCHOOL_MESSAGE =
  'That code belongs to a different school. Select the school it was issued for.'

/** Shown when the matching school code has passed its configured expiry. */
export const ACCESS_CODE_EXPIRED_MESSAGE =
  'That access code has expired. Ask your school for a current code.'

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
