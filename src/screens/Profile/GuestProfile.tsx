import {View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {useSession, useSessionApi} from '#/state/session'
import {useLoggedOutViewControls} from '#/state/shell/logged-out'
import {UserAvatar} from '#/view/com/util/UserAvatar'
import {atoms as a, useTheme} from '#/alf'
import {Button, ButtonText} from '#/components/Button'
import * as Layout from '#/components/Layout'
import {Text} from '#/components/Typography'

/**
 * The profile route for a guest session.
 *
 * A guest is an anonymous Supabase user with no `chapchap_profiles` row, so
 * every profile screen would 404 on the one actor the bottom bar always links
 * to: the visitor themselves. This screen stands in for it, and is also the
 * honest place to say the session cannot post, like or follow.
 */
export function GuestProfile() {
  const t = useTheme()
  const {t: l} = useLingui()
  const {currentAccount} = useSession()
  const {logoutCurrentAccount} = useSessionApi()
  const {requestSwitchToAccount} = useLoggedOutViewControls()

  const onCreateAccount = () => {
    // Signing the guest out first keeps the signup form on top of a clean slate
    // instead of an account that cannot do anything.
    logoutCurrentAccount('GuestProfile')
    requestSwitchToAccount({requestedAccount: 'new'})
  }

  return (
    <Layout.Content>
      <View
        testID="guestProfileScreen"
        style={[a.flex_1, a.align_center, a.px_xl, a.py_5xl, a.gap_lg]}>
        <UserAvatar type="user" size={72} avatar={undefined} />
        <Text style={[a.text_2xl, a.font_semi_bold]}>
          {currentAccount?.handle}
        </Text>
        <Text
          style={[
            a.text_md,
            a.text_center,
            a.leading_snug,
            {maxWidth: 380},
            t.atoms.text_contrast_medium,
          ]}>
          <Trans>
            You are browsing as a guest, so you can read your school's feed but
            not post, reply, like or follow.
          </Trans>
        </Text>
        <View style={[a.gap_sm, a.align_center, a.mt_md]}>
          <Button
            testID="guestProfileCreateAccountButton"
            color="primary"
            size="large"
            onPress={onCreateAccount}
            label={l`Create an account`}>
            <ButtonText>
              <Trans>Create an account</Trans>
            </ButtonText>
          </Button>
          <Button
            testID="guestProfileSignOutButton"
            color="secondary"
            size="large"
            onPress={() => logoutCurrentAccount('GuestProfile')}
            label={l`Sign out`}>
            <ButtonText>
              <Trans>Sign out</Trans>
            </ButtonText>
          </Button>
        </View>
      </View>
    </Layout.Content>
  )
}
