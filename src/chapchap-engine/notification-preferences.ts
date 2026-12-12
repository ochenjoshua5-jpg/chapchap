import {type app, type chat} from '#/lexicons'

/**
 * Notification preference defaults.
 *
 * These are what the notification settings screen shows before an account has
 * changed anything, and what a guest is answered with (guests have no profile
 * row, so they can never read or write the stored copy). They are deliberately
 * a plain literal rather than something derived from the lexicons: every field
 * is required by `app.bsky.notification.defs#preferences`, and the literal is
 * validated against that lexicon in the tests so a shape change cannot slip
 * through unnoticed.
 *
 * The values match what a new account expects: in-app notifications on for
 * everything, push off until the account opts in, and the "from everyone"
 * filter for the interactions that support one. `chat` is the deprecated
 * app-level field; the live chat preferences are the `chat.*` ones below.
 */
export function defaultAppNotificationPreferences(): app.bsky.notification.defs.Preferences {
  return {
    chat: {push: false, include: 'accepted'},
    like: {list: true, push: false, include: 'all'},
    quote: {list: true, push: false, include: 'all'},
    reply: {list: true, push: false, include: 'all'},
    follow: {list: true, push: false, include: 'all'},
    repost: {list: true, push: false, include: 'all'},
    mention: {list: true, push: false, include: 'all'},
    verified: {list: true, push: false},
    unverified: {list: true, push: false},
    likeViaRepost: {list: true, push: false, include: 'all'},
    subscribedPost: {list: true, push: false},
    repostViaRepost: {list: true, push: false, include: 'all'},
    starterpackJoined: {list: true, push: false},
  }
}

/**
 * Chat notification defaults, served by the `chat.bsky.notification.*` pair.
 * Chat surfaces are deferred in this build, but the settings screen reads these
 * independently of whether chat is reachable, so they must still resolve.
 */
export function defaultChatNotificationPreferences(): chat.bsky.notification.defs.Preferences {
  return {
    chat: {push: false, include: 'accepted'},
    chatRequest: {push: false, include: 'all'},
  }
}

/**
 * Overlay a partial update onto the stored preferences, field by field.
 *
 * `putPreferencesV2` accepts every field as optional and means "change only
 * what I sent" - a shallow spread would be enough today because each preference
 * is replaced whole, but naming it here keeps the merge in one place if a
 * nested field is ever added.
 */
export function mergeAppNotificationPreferences(
  stored: Partial<app.bsky.notification.defs.Preferences>,
  update: Partial<app.bsky.notification.defs.Preferences>,
): app.bsky.notification.defs.Preferences {
  const merged = {...defaultAppNotificationPreferences(), ...stored}
  for (const [key, value] of Object.entries(update)) {
    if (value !== undefined) {
      ;(merged as Record<string, unknown>)[key] = value
    }
  }
  return merged
}

/** Same, for the two-field chat preference object. */
export function mergeChatNotificationPreferences(
  stored: Partial<chat.bsky.notification.defs.Preferences>,
  update: Partial<chat.bsky.notification.defs.Preferences>,
): chat.bsky.notification.defs.Preferences {
  const merged = {...defaultChatNotificationPreferences(), ...stored}
  for (const [key, value] of Object.entries(update)) {
    if (value !== undefined) {
      ;(merged as Record<string, unknown>)[key] = value
    }
  }
  return merged
}
