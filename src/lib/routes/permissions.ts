export const ALLOW_LOGGED_OUT_ROUTE = {allowLoggedOut: true} as const

export const LOGGED_OUT_ACCESSIBLE_ROUTES = [
  {name: 'Support', path: '/support'},
  {name: 'PrivacyPolicy', path: '/support/privacy'},
  {name: 'TermsOfService', path: '/support/tos'},
  {name: 'CommunityGuidelines', path: '/support/community-guidelines'},
] as const

export function requiresLoginForRoute({
  hasSession,
  isNative,
  requireAuth,
  allowLoggedOut,
}: {
  hasSession: boolean
  isNative: boolean
  requireAuth: boolean
  allowLoggedOut: boolean
}): boolean {
  return !hasSession && (requireAuth || (isNative && !allowLoggedOut))
}

export function requiresSignupCompletionForRoute({
  hasSession,
  signupQueued,
  allowLoggedOut,
}: {
  hasSession: boolean
  signupQueued: boolean
  allowLoggedOut: boolean
}): boolean {
  return hasSession && signupQueued && !allowLoggedOut
}

export function requiresOnboardingForRoute({
  isOnboardingActive,
  allowLoggedOut,
}: {
  isOnboardingActive: boolean
  allowLoggedOut: boolean
}): boolean {
  return isOnboardingActive && !allowLoggedOut
}
