/**
 * URL helpers for the Invite Friends share sheet (APP-2142).
 *
 * Every action (QR payload, share sheet, clipboard) and the displayed label
 * all derive from the same canonical profile URL, so what the user reads
 * matches exactly what they copy/share. The displayed label simply drops the
 * `https://` scheme for readability.
 */

/**
 * The host that actually serves this app: `chapchapapp.vercel.app`, the
 * production alias of the `chapchap-web` Vercel project.
 *
 * This used to be `chapchap.app`, which is not ours - it belongs to an
 * unrelated product (a restaurant menu site), so every invite link pointed at
 * a stranger's website and 404'd on `/profile/{handle}`. The Vercel project
 * owns no custom domain at all; its only assigned domains are
 * `chapchapapp.vercel.app` and `chapchap-web.vercel.app`.
 *
 * `/profile/{handle}` is a real web route (`routes.ts` declares
 * `Profile: ['/profile/:name', ...]`, and `vercel.json` rewrites every path to
 * `index.html`), so the deep link lands on the invitee's profile screen.
 */
export const CHAPCHAP_WEB_ORIGIN = 'https://chapchapapp.vercel.app'

function stripLeadingAt(handle: string): string {
  return handle.startsWith('@') ? handle.slice(1) : handle
}

/** Canonical URL - used for QR payload, Share, and Copy. Empty handle -> empty string. */
export function getInviteShareUrl(handle: string): string {
  const bare = stripLeadingAt(handle)
  if (!bare) return ''
  return `${CHAPCHAP_WEB_ORIGIN}/profile/${bare}`
}

/**
 * Human-readable label shown in the "Invite link" field. This is the same
 * canonical URL as getInviteShareUrl with the `https://` scheme stripped, so
 * the displayed text always resolves and matches what Copy/Share use.
 */
export function getInviteDisplayUrl(handle: string): string {
  return getInviteShareUrl(handle).replace(/^https:\/\//, '')
}
