import {type StyleProp, type ViewStyle} from 'react-native'
import {type ModerationDecision} from '@bsky/sdk/moderation'
import {type Shadow} from '#/state/cache/types'
import {ProfileHeaderAlerts} from '#/components/moderation/ProfileHeaderAlerts'
import {type app} from '#/lexicons'

/** Account-label pills are not shown on one's own profile header. */
export function ProfileHeaderModeration({
  profile,
  moderation,
  isMe,
  isPlaceholderProfile,
  style,
}: {
  profile: Shadow<app.bsky.actor.defs.ProfileViewDetailed>
  moderation: ModerationDecision
  isMe: boolean
  isPlaceholderProfile?: boolean
  style: StyleProp<ViewStyle>
}) {
  if (isPlaceholderProfile || isMe) return null
  return (
    <ProfileHeaderAlerts
      profile={profile}
      moderation={moderation}
      style={style}
    />
  )
}
