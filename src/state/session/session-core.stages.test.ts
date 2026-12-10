import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals'

import {markUserFacing} from '#/chapchap-engine/http'

/*
 * The required sign-in stages are credential check, bundle build, moderation
 * config, and the session snapshot. Optional feature and age-assurance refreshes
 * run in the background, so their failures never become sign-in-stage errors.
 * When a required stage throws an *internal* error (the Hermes `Response.json` crash was
 * one), the student must not see a raw JavaScript message, and the log must say
 * which stage failed. An error that already carries a sentence - wrong password,
 * refused access code, no connection - is passed through untouched.
 */

const mockLogin =
  jest.fn<(params: unknown, hooks: unknown) => Promise<unknown>>()

jest.mock('#/chapchap-engine/ChapChapSession', () => ({
  ChapChapSession: {
    login: (params: unknown, hooks: unknown) => mockLogin(params, hooks),
    guestLogin: () => Promise.reject(new Error('unused')),
    resume: () => Promise.reject(new Error('unused')),
  },
}))
jest.mock('#/analytics', () => ({
  features: {refresh: () => Promise.resolve()},
}))
jest.mock('#/ageAssurance/data', () => ({
  prefetchAgeAssuranceServerData: () => Promise.resolve(),
}))
jest.mock('./clients', () => ({
  buildAppviewClient: () => ({}),
  buildChatClient: () => ({}),
  buildPdsClient: () => ({}),
  getPublicAppviewClient: () => ({}),
  getUnauthenticatedThrowingClient: () => ({}),
}))
jest.mock('./moderation', () => ({
  configureModerationForAccount: jest.fn(),
  configureModerationForGuest: jest.fn(),
}))
jest.mock('./network', () => ({
  networkAwareFetch: jest.fn(),
}))
jest.mock('#/logger', () => ({
  logger: {
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
  },
}))

const {createSessionBundleAndLogin} =
  require('./session-core') as typeof import('./session-core')
const {logger} = require('#/logger') as {
  logger: {error: jest.Mock}
}

const params = {
  service: 'https://project.supabase.co',
  identifier: 'student@example.test',
  password: 'secret-password',
}

describe('sign-in stages', () => {
  const originalDev = (globalThis as {__DEV__?: boolean}).__DEV__

  beforeEach(() => {
    mockLogin.mockReset()
    ;(logger.error as jest.Mock).mockClear()
  })

  afterEach(() => {
    ;(globalThis as {__DEV__?: boolean}).__DEV__ = originalDev
  })

  it('tags an internal failure with the stage in development', async () => {
    ;(globalThis as {__DEV__?: boolean}).__DEV__ = true
    mockLogin.mockRejectedValue(new TypeError('undefined is not a function'))

    await expect(createSessionBundleAndLogin(params, () => {})).rejects.toThrow(
      /^\[login:router\] undefined is not a function$/,
    )
    expect(logger.error).toHaveBeenCalledWith(
      'Sign-in stage failed',
      expect.objectContaining({
        stage: 'router',
        error: 'undefined is not a function',
      }),
    )
  })

  it('shows only a friendly sentence in production', async () => {
    ;(globalThis as {__DEV__?: boolean}).__DEV__ = false
    mockLogin.mockRejectedValue(new TypeError('undefined is not a function'))

    await expect(createSessionBundleAndLogin(params, () => {})).rejects.toThrow(
      'We could not finish signing you in. Check your connection and try again.',
    )
    expect(logger.error).toHaveBeenCalled()
  })

  it('never rewrites a message that is already a sentence for a student', async () => {
    ;(globalThis as {__DEV__?: boolean}).__DEV__ = false
    mockLogin.mockRejectedValue(
      markUserFacing(new Error('Wrong email or password.')),
    )

    await expect(createSessionBundleAndLogin(params, () => {})).rejects.toThrow(
      'Wrong email or password.',
    )
    expect(logger.error).not.toHaveBeenCalled()
  })
})
