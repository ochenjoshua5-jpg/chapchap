import {useState} from 'react'
import {View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {updatePassword} from '#/chapchap-engine/auth-client'
import {isNetworkError} from '#/lib/strings/errors'
import {logger} from '#/logger'
import {useTheme} from '#/alf'
import {AuthScreen, PrimaryButton} from '#/components/auth'
import {PasswordField} from '#/components/forms/PasswordField'
import * as TextField from '#/components/forms/TextField'
import {Text} from '#/components/Typography'
import {useAnalytics} from '#/analytics'

export function SetNewPasswordForm({
  error,
  recoveryToken,
  setError,
  onRequestAnotherLink,
  onPasswordSet,
}: {
  error: string
  recoveryToken?: string
  setError: (value: string) => void
  onRequestAnotherLink: () => void
  onPasswordSet: () => void
}) {
  const {t: l} = useLingui()
  const t = useTheme()
  const ax = useAnalytics()

  const [isProcessing, setIsProcessing] = useState(false)
  const [password, setPassword] = useState('')

  const onPressNext = async () => {
    if (!recoveryToken) {
      setError(
        l`This password reset link is invalid or expired. Request a new one.`,
      )
      ax.metric('signin:passwordResetFailure', {})
      return
    }
    if (!password) {
      setError(l`Please enter a password.`)
      return
    }
    if (password.length < 8) {
      setError(l`Use at least 8 characters.`)
      return
    }

    setError('')
    setIsProcessing(true)

    try {
      await updatePassword(recoveryToken, password)
      ax.metric('signin:passwordResetSuccess', {})
      onPasswordSet()
    } catch (err) {
      logger.warn('Failed to set new password', {error: err})
      ax.metric('signin:passwordResetFailure', {})
      setIsProcessing(false)
      if (isNetworkError(err)) {
        setError(
          l`Unable to contact ChapChap. Please check your Internet connection.`,
        )
      } else if (
        err instanceof Error &&
        'code' in err &&
        err.code === 'WeakPassword'
      ) {
        setError(err.message)
      } else {
        setError(
          l`This password reset link is invalid or expired. Request a new one.`,
        )
      }
    }
  }

  if (!recoveryToken) {
    return (
      <AuthScreen
        testID="setNewPasswordForm"
        centerContent
        title={<Trans>Set new password</Trans>}
        subtitle={
          <Trans>
            This password reset link is invalid or expired. Request a new one.
          </Trans>
        }>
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
          testID="requestAnotherPasswordResetLinkButton"
          label={l`Request another reset link`}
          onPress={onRequestAnotherLink}>
          <Trans>Request another reset link</Trans>
        </PrimaryButton>
      </AuthScreen>
    )
  }

  return (
    <AuthScreen
      testID="setNewPasswordForm"
      title={<Trans>Set new password</Trans>}
      subtitle={<Trans>Enter a new password for your account.</Trans>}>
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
        label={l`Update password`}
        loading={isProcessing}
        disabled={isProcessing}
        onPress={() => void onPressNext()}>
        <Trans>Update password</Trans>
      </PrimaryButton>
    </AuthScreen>
  )
}
