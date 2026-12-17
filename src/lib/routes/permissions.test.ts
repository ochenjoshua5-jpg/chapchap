import {describe, expect, it} from '@jest/globals'

import {router} from '#/routes'
import {
  ALLOW_LOGGED_OUT_ROUTE,
  LOGGED_OUT_ACCESSIBLE_ROUTES,
  requiresLoginForRoute,
  requiresOnboardingForRoute,
  requiresSignupCompletionForRoute,
} from './permissions'

describe('signed-out routes', () => {
  it.each(LOGGED_OUT_ACCESSIBLE_ROUTES)(
    '$name resolves as a public route and is not blocked by onboarding gates',
    ({name, path}) => {
      expect(router.matchPath(path)?.[0]).toBe(name)
      expect(ALLOW_LOGGED_OUT_ROUTE.allowLoggedOut).toBe(true)
      expect(
        requiresLoginForRoute({
          hasSession: false,
          isNative: true,
          requireAuth: false,
          ...ALLOW_LOGGED_OUT_ROUTE,
        }),
      ).toBe(false)
      expect(
        requiresOnboardingForRoute({
          isOnboardingActive: true,
          ...ALLOW_LOGGED_OUT_ROUTE,
        }),
      ).toBe(false)
      expect(
        requiresSignupCompletionForRoute({
          hasSession: true,
          signupQueued: true,
          ...ALLOW_LOGGED_OUT_ROUTE,
        }),
      ).toBe(false)
    },
  )
})

describe('protected route gates', () => {
  it('keeps onboarding and queued-signup gates for routes not marked public', () => {
    expect(
      requiresOnboardingForRoute({
        isOnboardingActive: true,
        allowLoggedOut: false,
      }),
    ).toBe(true)
    expect(
      requiresSignupCompletionForRoute({
        hasSession: true,
        signupQueued: true,
        allowLoggedOut: false,
      }),
    ).toBe(true)
  })
})

describe('requiresLoginForRoute', () => {
  it('allows legal and support routes to render signed out on web and native', () => {
    expect(
      requiresLoginForRoute({
        hasSession: false,
        isNative: true,
        requireAuth: false,
        allowLoggedOut: true,
      }),
    ).toBe(false)
    expect(
      requiresLoginForRoute({
        hasSession: false,
        isNative: false,
        requireAuth: false,
        allowLoggedOut: true,
      }),
    ).toBe(false)
  })

  it('keeps protected routes behind login', () => {
    expect(
      requiresLoginForRoute({
        hasSession: false,
        isNative: true,
        requireAuth: true,
        allowLoggedOut: true,
      }),
    ).toBe(true)
  })

  it('preserves the native signed-out gate for other unprotected screens', () => {
    expect(
      requiresLoginForRoute({
        hasSession: false,
        isNative: true,
        requireAuth: false,
        allowLoggedOut: false,
      }),
    ).toBe(true)
    expect(
      requiresLoginForRoute({
        hasSession: false,
        isNative: false,
        requireAuth: false,
        allowLoggedOut: false,
      }),
    ).toBe(false)
  })

  it('never replaces an authenticated screen with the login gate', () => {
    expect(
      requiresLoginForRoute({
        hasSession: true,
        isNative: true,
        requireAuth: true,
        allowLoggedOut: false,
      }),
    ).toBe(false)
  })
})
