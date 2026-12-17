import {Trans, useLingui} from '@lingui/react/macro'

import {useLoggedOutViewControls} from '#/state/shell/logged-out'
import {useSession, useSessionApi} from '#/state/session'
import {useCloseAllActiveElements} from '#/state/util'
import {PersonPlus_Stroke2_Corner2_Rounded as PersonPlusIcon} from '#/components/icons/Person'
import * as Prompt from '#/components/Prompt'
import * as SettingsList from './SettingsList'

/** Opens the signup form from a guest Settings screen. */
export function GuestCreateAccountRow() {
  const {t: l} = useLingui()
  const {requestSwitchToAccount} = useLoggedOutViewControls()
  const closeEverything = useCloseAllActiveElements()

  const onCreateAccount = () => {
    requestSwitchToAccount({requestedAccount: 'new'})
    closeEverything()
  }

  return (
    <SettingsList.PressableItem
      onPress={onCreateAccount}
      label={l`Create account`}>
      <SettingsList.ItemIcon icon={PersonPlusIcon} />
      <SettingsList.ItemText>
        <Trans>Create account</Trans>
      </SettingsList.ItemText>
    </SettingsList.PressableItem>
  )
}

/** Opens the account switcher on its signup side for signed-in users. */
export function AddAccountRow() {
  const {t: l} = useLingui()
  const {setShowLoggedOut} = useLoggedOutViewControls()
  const closeEverything = useCloseAllActiveElements()

  const onAddAnotherAccount = () => {
    setShowLoggedOut(true)
    closeEverything()
  }

  return (
    <SettingsList.PressableItem
      onPress={onAddAnotherAccount}
      label={l`Add another account`}>
      <SettingsList.ItemIcon icon={PersonPlusIcon} />
      <SettingsList.ItemText>
        <Trans>Add another account</Trans>
      </SettingsList.ItemText>
    </SettingsList.PressableItem>
  )
}

/** Sign out all accounts only after a signed-in user confirms the action. */
export function SettingsSignOutRow({isGuest}: {isGuest: boolean}) {
  const {t: l} = useLingui()
  const {currentAccount} = useSession()
  const {logoutEveryAccount, logoutCurrentAccount, removeAccount} =
    useSessionApi()
  const signOutPromptControl = Prompt.usePromptControl()

  const onPress = () => {
    if (isGuest && currentAccount) {
      removeAccount(currentAccount)
    } else if (isGuest) {
      logoutCurrentAccount('Settings')
    } else {
      signOutPromptControl.open()
    }
  }

  return (
    <>
      <SettingsList.PressableItem
        destructive
        onPress={onPress}
        label={isGuest ? l`Leave guest mode` : l`Sign out`}>
        <SettingsList.ItemText>
          {isGuest ? <Trans>Leave guest mode</Trans> : <Trans>Sign out</Trans>}
        </SettingsList.ItemText>
      </SettingsList.PressableItem>
      {!isGuest && (
        <Prompt.Basic
          control={signOutPromptControl}
          title={l`Sign out?`}
          description={l`You will be signed out of all your accounts.`}
          onConfirm={() => logoutEveryAccount('Settings')}
          confirmButtonCta={l`Sign out`}
          cancelButtonCta={l`Cancel`}
          confirmButtonColor="negative"
        />
      )}
    </>
  )
}
