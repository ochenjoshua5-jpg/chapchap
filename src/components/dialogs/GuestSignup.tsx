import {useCallback, useEffect} from 'react'
import {View} from 'react-native'
import {msg} from '@lingui/core/macro'
import {Trans, useLingui} from '@lingui/react/macro'

import {GUEST_READ_ONLY_MESSAGE} from '#/lib/constants'
import {onGuestAccountSheetRequested} from '#/lib/guestAccountSheet'
import {useSessionApi} from '#/state/session'
import {useLoggedOutViewControls} from '#/state/shell/logged-out'
import {useCloseAllActiveElements} from '#/state/util'
import {atoms as a, useBreakpoints, useTheme, web} from '#/alf'
import {Button, ButtonText} from '#/components/Button'
import * as Dialog from '#/components/Dialog'
import {Text} from '#/components/Typography'
import {IS_NATIVE} from '#/env'

/**
 * The one thing a guest meets when they reach a write surface.
 *
 * A guest is a real, signed-in session (an anonymous Supabase user with a
 * read-only grant), so the write used to travel to the database and come back as
 * an unhandled error. Every write surface calls `useRequireAuth`, which sends
 * guests here instead: one sheet, one wording, one way out.
 */
export function GuestSignupDialog() {
  const t = useTheme()
  const {t: l} = useLingui()
  const {gtMobile} = useBreakpoints()
  const control = Dialog.useDialogControl()
  const showAccountSetup = useShowAccountSetup()

  useEffect(() => onGuestAccountSheetRequested(() => control.open()), [control])

  return (
    <Dialog.Outer control={control}>
      <Dialog.Handle />
      <Dialog.ScrollableInner
        label={l`Create an account to do this`}
        style={[a.w_full, gtMobile && web({width: 'auto', maxWidth: 420})]}>
        <View
          testID="guestSignupSheet"
          style={[!IS_NATIVE && a.p_2xl, a.gap_lg]}>
          <Text style={[a.text_xl, a.font_semi_bold, t.atoms.text]}>
            <Trans>Create an account to do this</Trans>
          </Text>
          <Text style={[a.text_md, a.leading_snug, t.atoms.text_contrast_high]}>
            {GUEST_READ_ONLY_MESSAGE}
          </Text>
          <View style={[a.gap_sm, a.pt_sm]}>
            <Button
              testID="guestSignupCreateButton"
              color="primary"
              size="large"
              label={l`Create account`}
              onPress={() => control.close(() => showAccountSetup())}>
              <ButtonText>
                <Trans>Create account</Trans>
              </ButtonText>
            </Button>
            <Button
              testID="guestSignupDismissButton"
              color="secondary"
              size="large"
              label={l`Not now`}
              onPress={() => control.close()}>
              <ButtonText>
                <Trans>Not now</Trans>
              </ButtonText>
            </Button>
          </View>
        </View>
      </Dialog.ScrollableInner>
    </Dialog.Outer>
  )
}

/**
 * Leaves guest mode and opens the create-account form. A guest already holds a
 * session, and the signup form lives behind the signed-out shell, so that
 * session has to go first.
 */
export function useShowAccountSetup() {
  const {logoutCurrentAccount} = useSessionApi()
  const {requestSwitchToAccount} = useLoggedOutViewControls()
  const closeAllActiveElements = useCloseAllActiveElements()

  return useCallback(() => {
    closeAllActiveElements()
    requestSwitchToAccount({requestedAccount: 'new'})
    logoutCurrentAccount('GuestProfile')
  }, [closeAllActiveElements, requestSwitchToAccount, logoutCurrentAccount])
}
