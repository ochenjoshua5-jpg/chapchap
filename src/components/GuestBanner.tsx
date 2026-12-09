import {View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {useSession} from '#/state/session'
import {atoms as a, useTheme} from '#/alf'
import {Button, ButtonText} from '#/components/Button'
import {useShowAccountSetup} from '#/components/dialogs/GuestSignup'
import {Text} from '#/components/Typography'

/**
 * Says out loud what a guest session is.
 *
 * Without it a first-time visitor sees a feed that looks like any other and only
 * discovers the read-only rule by tapping something. Sits at the top of the feed,
 * uses the theme's contrast tokens so it is readable in light and dark, and
 * carries the one action that changes the situation.
 */
export function GuestBanner() {
  const {isGuest} = useSession()
  const t = useTheme()
  const {t: l} = useLingui()
  const showAccountSetup = useShowAccountSetup()

  if (!isGuest) return null

  return (
    <View
      testID="guestBanner"
      style={[
        a.gap_sm,
        a.px_lg,
        a.py_md,
        t.atoms.bg_contrast_25,
        a.border_b,
        t.atoms.border_contrast_low,
      ]}>
      <Text style={[a.text_sm, a.leading_snug, t.atoms.text_contrast_high]}>
        <Trans>
          Exploring as a guest. Create an account to post, like, reply and
          follow.
        </Trans>
      </Text>
      <Button
        testID="guestBannerCreateButton"
        color="primary"
        size="small"
        label={l`Create account`}
        onPress={showAccountSetup}>
        <ButtonText>
          <Trans>Create account</Trans>
        </ButtonText>
      </Button>
    </View>
  )
}
