import {Trans, useLingui} from '@lingui/react/macro'

import {useSession, useSessionApi} from '#/state/session'
import {useLoggedOutViewControls} from '#/state/shell/logged-out'
import {atoms as a} from '#/alf'
import {Button, ButtonText} from '#/components/Button'
import * as Layout from '#/components/Layout'
import {Text} from '#/components/Typography'
import {IS_NATIVE} from '#/env'

/** Notifications are account-only, so guests get clear account and exit actions. */
export function GuestNotificationsView() {
  const {t: l} = useLingui()
  const {currentAccount} = useSession()
  const {removeAccount} = useSessionApi()
  const {requestSwitchToAccount} = useLoggedOutViewControls()

  return (
    <Layout.Screen testID="notificationsScreen" noInsetTop={IS_NATIVE}>
      <Layout.Header.Outer>
        <Layout.Header.Content>
          <Layout.Header.TitleText>
            <Trans>Notifications</Trans>
          </Layout.Header.TitleText>
        </Layout.Header.Content>
      </Layout.Header.Outer>
      <Layout.Center style={[a.flex_1, a.px_xl, a.gap_lg]}>
        <Text style={[a.text_lg, a.text_center]}>
          <Trans>Create an account to get notifications</Trans>
        </Text>
        <Button
          testID="guestNotificationsSignUpButton"
          label={l`Sign up`}
          color="primary"
          onPress={() => requestSwitchToAccount({requestedAccount: 'new'})}>
          <ButtonText>
            <Trans>Sign up</Trans>
          </ButtonText>
        </Button>
        <Button
          testID="leaveGuestModeButton"
          label={l`Leave guest mode`}
          color="secondary"
          onPress={() => {
            if (currentAccount) removeAccount(currentAccount)
          }}>
          <ButtonText>
            <Trans>Leave guest mode</Trans>
          </ButtonText>
        </Button>
      </Layout.Center>
    </Layout.Screen>
  )
}
