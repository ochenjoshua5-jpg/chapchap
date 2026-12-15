import {LexError, XrpcResponseError} from '@atproto/lex'
import {beforeAll, describe, expect, it} from '@jest/globals'
import {i18n} from '@lingui/core'

import {cleanError, safeErrorMessage} from '../errors'

/*
 * `cleanError` returns translated copy, so a locale has to be active. With no
 * catalog loaded, Lingui falls back to the source message.
 */
beforeAll(() => {
  i18n.loadAndActivate({locale: 'en', messages: {}})
})

/**
 * A stand-in for the method schema an `XrpcResponseError` is built against.
 * The generated lexicons are not available yet, and `XrpcResponseError` only
 * reads `method` back out for `matchesSchemaErrors()`, which these tests never
 * call - so a minimal object is enough.
 */
const method = {
  nsid: 'com.atproto.server.createAccount',
  type: 'procedure',
  errors: ['HandleNotAvailable'],
} as unknown as ConstructorParameters<typeof XrpcResponseError>[0]

/** An error as the lex client builds one from a JSON error response body. */
function xrpcResponseError(
  error: string,
  message: string,
  status: number = 400,
) {
  return new XrpcResponseError(method, new Response(null, {status}), {
    encoding: 'application/json',
    body: {error, message},
  })
}

/**
 * An error as the lex client builds one from a response with no XRPC error
 * payload: the code is derived from the HTTP status, and the message is a
 * generic overview of the response.
 */
function xrpcStatusError(status: number) {
  return new XrpcResponseError(method, new Response(null, {status}), undefined)
}

describe('cleanError', () => {
  it('safely handles unreadable error objects', () => {
    expect(safeErrorMessage(Object.create(null))).toBe(
      'Something went wrong. Please try again.',
    )
  })

  it('never surfaces raw unknown error details in a safe error message', () => {
    expect(safeErrorMessage(new Error('secret server detail'))).toBe(
      'Something went wrong. Please try again.',
    )
    expect(
      safeErrorMessage(xrpcResponseError('PGRST123', 'database internals')),
    ).toBe('Something went wrong. Please try again.')
    expect(
      safeErrorMessage(Object.assign(new Error('denied'), {code: '42501'})),
    ).toBe("You don't have permission to do that.")
  })

  it.each([
    [
      Object.assign(new Error('internal'), {code: '42501'}),
      "You don't have permission to do that.",
    ],
    [
      Object.assign(new Error('internal'), {code: '23505'}),
      'That action was already completed.',
    ],
    [
      Object.assign(new Error('internal'), {code: '23503'}),
      'That item is no longer available.',
    ],
    [
      xrpcResponseError('PGRST123', 'secret server details'),
      'Something went wrong. Please try again.',
    ],
    [
      new TypeError('Invalid uploadBlob input: undefined'),
      'Something went wrong. Please try again.',
    ],
    [
      new RangeError('internal details'),
      'Something went wrong. Please try again.',
    ],
  ])('returns safe copy for internal errors', (error, expected) => {
    expect(cleanError(error)).toBe(expected)
  })

  it('surfaces the clean message of a lex error', () => {
    const e = xrpcResponseError('HandleNotAvailable', 'Handle already taken')
    // The raw stringification is class- and code-prefixed, so it must not leak.
    expect(e.toString()).toBe(
      'XrpcResponseError: [HandleNotAvailable] Handle already taken',
    )
    expect(cleanError(e)).toBe('Handle already taken')
  })

  it('falls back to the lexicon code when a lex error has no message', () => {
    // `Error` defaults an absent message to the empty string.
    const e = new LexError('InvalidRequest')
    expect(e.toString()).toBe('LexError: [InvalidRequest] ')
    expect(cleanError(e)).toBe('InvalidRequest')
  })

  it('matches the upstream-failure branch on a lex error code', () => {
    // 502 maps to the space-free `UpstreamFailure` lexicon code.
    const e = xrpcStatusError(502)
    expect(e.error).toBe('UpstreamFailure')
    expect(cleanError(e)).toBe(
      'The server appears to be experiencing issues. Please try again in a few moments.',
    )
  })

  it('matches NotEnoughResources', () => {
    expect(cleanError(xrpcStatusError(503))).toBe(
      'The server appears to be experiencing issues. Please try again in a few moments.',
    )
  })

  it('matches the app-password branch on a lex error message', () => {
    const e = xrpcResponseError('InvalidToken', 'Bad token scope')
    expect(cleanError(e)).toBe(
      'This feature is not available while using an App Password. Please sign in with your main password.',
    )
  })

  it('matches the network-error branch on a lex error message', () => {
    const e = xrpcResponseError('InternalServerError', 'Failed to fetch', 500)
    expect(cleanError(e)).toBe(
      'Unable to connect. Please check your internet connection and try again.',
    )
  })

  it('matches Expo fetch network errors', () => {
    const e = new Error(
      'Unexpected fetchHandler() error: fetch failed: UnexpectedException: The network connection was lost. (at ExpoModulesCore/Promise.swift:56)',
    )
    expect(cleanError(e)).toBe(
      'Unable to connect. Please check your internet connection and try again.',
    )
  })

  it('turns a 401 into the sign-in prompt, not a server error', () => {
    /*
     * The lex client derives `AuthenticationRequired` from a 401. That is the
     * answer the logged-out client gives every account-only read, so it has to
     * read as the next step a person can take - not "Upstream server responded
     * with a 401 error".
     */
    const e = xrpcStatusError(401)
    expect(e.error).toBe('AuthenticationRequired')
    expect(cleanError(e)).toBe('Sign in to continue')
  })

  it('keeps the message the logged-out client writes', () => {
    const e = xrpcResponseError(
      'AuthenticationRequired',
      'Sign in to continue',
      401,
    )
    expect(cleanError(e)).toBe('Sign in to continue')
  })

  it('recognises the unauthenticated client error by name', () => {
    // `NotAuthenticatedError` is thrown as a JS error, so only the name is
    // available - see `isSignedOutError`.
    const e = new Error('Not authenticated')
    e.name = 'NotAuthenticatedError'
    expect(cleanError(e)).toBe('Sign in to continue')
  })

  it.each([
    'Session refresh temporarily unavailable',
    'Session resume timed out',
  ])(
    'maps transient session failures to the server retry message: %s',
    error => {
      expect(cleanError(new Error(error))).toBe(
        'The server appears to be experiencing issues. Please try again in a few moments.',
      )
    },
  )

  it.each(['ExpiredToken', 'InvalidToken'])(
    'maps %s to the existing safe expired-session message',
    error => {
      expect(cleanError(xrpcResponseError(error, ''))).toBe(
        'Sorry! Your session expired. Please sign in again.',
      )
    },
  )

  it('replaces the engine 501 with a plain-English message', () => {
    const e = xrpcResponseError(
      'MethodNotImplemented',
      'This operation is not implemented',
      501,
    )
    expect(cleanError(e)).toBe('This feature is not available yet')
    expect(cleanError(e)).not.toMatch(/not implemented/i)
  })

  it('strips a leading "Error: " from a plain error', () => {
    expect(cleanError(new Error('Something broke'))).toBe('Something broke')
  })

  it('passes strings through', () => {
    expect(cleanError('Something broke')).toBe('Something broke')
    expect(cleanError('')).toBe('')
    expect(cleanError(undefined)).toBe('')
  })
})
