import {getAppUrl} from '#/env/common'

/**
 * URL helpers for the Invite Friends share sheet.
 *
 * The QR payload, share sheet, clipboard value and displayed label all derive
 * from one canonical in-app profile URL, so what the pupil sees is what they
 * copy and share. The deployment origin is configured once through
 * EXPO_PUBLIC_APP_BASE_URL.
 */
function stripLeadingAt(handle: string): string {
  return handle.startsWith('@') ? handle.slice(1) : handle
}

/** Canonical URL - used for QR payload, Share, and Copy. Empty handle -> empty string. */
export function getInviteShareUrl(handle: string): string {
  const bare = stripLeadingAt(handle)
  if (!bare) return ''
  return getAppUrl(`/profile/${bare}`)
}

/** Human-readable version of the same canonical URL without the scheme. */
export function getInviteDisplayUrl(handle: string): string {
  return getInviteShareUrl(handle).replace(/^https?:\/\//, '')
}
