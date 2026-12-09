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
