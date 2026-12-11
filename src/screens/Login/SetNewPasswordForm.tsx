import {useState} from 'react'
import {View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {createServiceClient} from '#/lib/lexClient'
import {cleanError, isNetworkError} from '#/lib/strings/errors'
import {checkAndFormatResetCode} from '#/lib/strings/password'
import {logger} from '#/logger'
import {useTheme} from '#/alf'
import {AuthScreen, PrimaryButton} from '#/components/auth'
import {TokenField} from '#/components/dialogs/EmailDialog/components/TokenField'
import {PasswordField} from '#/components/forms/PasswordField'
import * as TextField from '#/components/forms/TextField'
import {Text} from '#/components/Typography'
import {useAnalytics} from '#/analytics'
import {com} from '#/lexicons'

export const SetNewPasswordForm = ({
  error,
  serviceUrl,
  setError,
  onPressBack: _onPressBack,
  onPasswordSet,
}: {
  error: string
  serviceUrl: string
  setError: (v: string) => void
  onPressBack: () => void
  onPasswordSet: () => void
}) => {
  const {t: l} = useLingui()
  const t = useTheme()
  const ax = useAnalytics()

  const [isProcessing, setIsProcessing] = useState<boolean>(false)
  const [resetCode, setResetCode] = useState<string>('')
  const [password, setPassword] = useState<string>('')

  const onPressNext = async () => {
    // Check that the code is correct. We do this again just incase the user enters the code after their pw and we
    // don't get to call onBlur first
    const formattedCode = checkAndFormatResetCode(resetCode)

    if (!formattedCode) {
      setError(
        l`You have entered an invalid code. It should look like XXXXX-XXXXX.`,
      )
      ax.metric('signin:passwordResetFailure', {})
      return
    }

    // TODO Better password strength check
    if (!password) {
      setError(l`Please enter a password.`)
      return
    }

    setError('')
    setIsProcessing(true)

    try {
      /*
       * Pre-auth request against a user-chosen host, so it goes through a
       * one-off service client rather than a session-scoped one.
       */
      const client = createServiceClient(serviceUrl)
      await client.call(com.atproto.server.resetPassword, {
        token: formattedCode,
        password,
      })
      onPasswordSet()
      ax.metric('signin:passwordResetSuccess', {})
    } catch (err) {
      logger.warn('Failed to set new password', {error: err})
      ax.metric('signin:passwordResetFailure', {})
      setIsProcessing(false)
      if (isNetworkError(err)) {
        setError(
          l`Unable to contact your service. Please check your Internet connection.`,
        )
      } else {
        setError(cleanError(err))
      }
    }
  }

  return (
    <AuthScreen
      testID="setNewPasswordForm"
      title={
        <Text>
          <Trans>Set new password</Trans>
        </Text>
      }
      subtitle={
        <Text>
          <Trans>
            You will receive an email with a "reset code." Enter that code here,
            then enter your new password.
          </Trans>
        </Text>
      }>
      <View>
        <TextField.LabelText>
          <Trans>Reset code</Trans>
        </TextField.LabelText>
        <View style={{marginTop: 8}}>
          <TokenField
            testID="resetCodeInput"
            autoFocus={true}
            editable={!isProcessing}
            value={resetCode}
            onChangeText={setResetCode}
            onFocus={() => setError('')}
          />
        </View>
      </View>
      <View>
        <TextField.LabelText>
          <Trans>New password</Trans>
        </TextField.LabelText>
        <View style={{marginTop: 8}}>
          <PasswordField
            testID="newPasswordInput"
            label={l`Enter a password`}
            returnKeyType="done"
            autoComplete="new-password"
            passwordRules="minlength: 8;"
            clearButtonMode="while-editing"
            value={password}
            onChangeText={setPassword}
            onSubmitEditing={() => void onPressNext()}
            editable={!isProcessing}
            accessibilityHint={l`Input new password`}
          />
        </View>
      </View>
      {error ? (
        <Text
          accessibilityRole="alert"
          style={[
            {fontSize: 13, lineHeight: 18, color: t.palette.negative_500},
          ]}>
          {error}
        </Text>
      ) : null}
      <PrimaryButton
        testID="setNewPasswordNextButton"
        label={l`Next`}
        loading={isProcessing}
        disabled={isProcessing}
        onPress={() => void onPressNext()}>
        <Text>
          <Trans>Next</Trans>
        </Text>
      </PrimaryButton>
    </AuthScreen>
  )
}
