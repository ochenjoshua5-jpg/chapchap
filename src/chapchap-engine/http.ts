/**
 * HTTP helpers shared by the ChapChap engine and the session clients.
 *
 * Why this file exists: the static `Response.json` helper is a method added
 * to the web Response class (and to Node 18+), but React Native's `fetch`
 * polyfill only defines the instance methods. On Hermes `Response.json` is
 * `undefined`, so building a response that way throws
 * `TypeError: undefined is not a function` - on the success path *and* in the
 * catch block that was supposed to handle failures, which is how a wrong
 * password turned into a crash.
 *
 * Everything that needs to build a response now goes through `jsonResponse`,
 * which only uses the constructor and the methods React Native does provide.
 * `scripts/check-no-response-json.mjs` keeps it that way.
 */

/** Build a JSON `Response` using only APIs React Native/Hermes implements. */
export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'Content-Type': 'application/json'},
  })
}

/**
 * Marks an error whose `message` is already a sentence written for a student
 * ("Wrong email or password.", "No connection. Check your internet and retry.").
 *
 * The session stages use this to decide what may be shown verbatim and what has
 * to be replaced by a friendly sentence, so an internal `TypeError` never
 * reaches a student's screen.
 */
const USER_FACING = 'userFacing'

export function markUserFacing<T extends Error>(error: T): T {
  Object.defineProperty(error, USER_FACING, {
    value: true,
    enumerable: false,
    writable: false,
  })
  return error
}

/** Shorthand for `throw markUserFacing(new Error(message))`. */
export function userFacingError(message: string): Error {
  return markUserFacing(new Error(message))
}

export function isUserFacingError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as Record<string, unknown>)[USER_FACING] === true
  )
}

/** A safe XRPC error used after Supabase rejects an expired/invalid session. */
export class SessionTokenError extends Error {
  constructor(
    readonly code: 'ExpiredToken' | 'InvalidToken',
    readonly status: 400 | 401,
  ) {
    super(code)
    this.name = 'SessionTokenError'
  }
}
