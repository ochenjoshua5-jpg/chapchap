import {Trans, useLingui} from '@lingui/react/macro'

import {AuthScreen, PrimaryButton} from '#/components/auth'

export const PasswordUpdatedForm = ({
  onPressNext,
}: {
  onPressNext: () => void
}) => {
  const {t: l} = useLingui()

  return (
    <AuthScreen
      testID="passwordUpdatedForm"
      centerContent
      title={<Trans>Password updated!</Trans>}
      subtitle={<Trans>You can now sign in with your new password.</Trans>}>
      <PrimaryButton
        testID="passwordUpdatedOkayButton"
        onPress={onPressNext}
        label={l`Okay`}>
        <Trans>Okay</Trans>
      </PrimaryButton>
    </AuthScreen>
  )
}
