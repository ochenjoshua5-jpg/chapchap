import {Trans, useLingui} from '@lingui/react/macro'

import {AuthScreen, PrimaryButton} from '#/components/auth'
import {Text} from '#/components/Typography'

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
      title={
        <Text>
          <Trans>Password updated!</Trans>
        </Text>
      }
      subtitle={
        <Text>
          <Trans>You can now sign in with your new password.</Trans>
        </Text>
      }>
      <PrimaryButton
        testID="passwordUpdatedOkayButton"
        onPress={onPressNext}
        label={l`Okay`}>
        <Text>
          <Trans>Okay</Trans>
        </Text>
      </PrimaryButton>
    </AuthScreen>
  )
}
