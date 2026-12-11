import {useCallback, useState} from 'react'
import {Keyboard, View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'
import * as EmailValidator from 'email-validator'

import {createServiceClient} from '#/lib/lexClient'
import {cleanError, isNetworkError} from '#/lib/strings/errors'
import {logger} from '#/logger'
import {atoms as a, useTheme} from '#/alf'
import {AuthField, AuthScreen, PrimaryButton, TextLink} from '#/components/auth'
import {HostingProvider} from '#/components/forms/HostingProvider'
import {At_Stroke2_Corner0_Rounded as At} from '#/components/icons/At'
import {Text} from '#/components/Typography'
import {com} from '#/lexicons'

type ServiceDescription = com.atproto.server.describeServer.$OutputBody

export const ForgotPasswordForm = ({
  error,
  serviceUrl,
  serviceDescription,
  setError,
  setServiceUrl,
  onPressBack: _onPressBack,
  onEmailSent,
}: {
  error: string
  serviceUrl: string
  serviceDescription: ServiceDescription | undefined
  setError: (v: string) => void
  setServiceUrl: (v: string) => void
  onPressBack: () => void
  onEmailSent: () => void
}) => {
  const t = useTheme()
  const [isProcessing, setIsProcessing] = useState<boolean>(false)
  const [email, setEmail] = useState<string>('')
  const {t: l} = useLingui()

  const onPressSelectService = useCallback(() => {
    Keyboard.dismiss()
  }, [])

  const onPressNext = async () => {
    if (!EmailValidator.validate(email)) {
      return setError(l`Your email appears to be invalid.`)
    }

    setError('')
    setIsProcessing(true)

    try {
      /*
       * Pre-auth request against a user-chosen host, so it goes through a
       * one-off service client rather than a session-scoped one.
       */
      const client = createServiceClient(serviceUrl)
      await client.call(com.atproto.server.requestPasswordReset, {email})
      onEmailSent()
    } catch (err) {
      logger.warn('Failed to request password reset', {error: err})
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
      testID="forgotPasswordForm"
      title={
        <Text>
          <Trans>Reset password</Trans>
        </Text>
      }
      subtitle={
        <Text>
          <Trans>
            Enter the email you used to create your account. We'll send you a
            "reset code" so you can set a new password.
          </Trans>
        </Text>
      }>
      <View>
        <Text
          style={[
            {fontSize: 14, lineHeight: 20, fontWeight: '500'},
            t.atoms.text_contrast_medium,
            a.mb_sm,
          ]}>
          <Trans>Hosting provider</Trans>
        </Text>
        <HostingProvider
          serviceUrl={serviceUrl}
          onSelectServiceUrl={setServiceUrl}
          onOpenDialog={onPressSelectService}
        />
      </View>
      <AuthField
        testID="forgotPasswordEmail"
        label={l`Email address`}
        icon={At}
        placeholder="you@example.com"
        autoCapitalize="none"
        autoFocus
        autoCorrect={false}
        autoComplete="email"
        keyboardType="email-address"
        value={email}
        onChangeText={setEmail}
        editable={!isProcessing}
        accessibilityHint={l`Sets email for password reset`}
        onSubmitEditing={() => void onPressNext()}
        returnKeyType="done"
      />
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
        testID="forgotPasswordNextButton"
        label={!serviceDescription ? l`Connecting to service…` : l`Next`}
        loading={isProcessing}
        disabled={isProcessing || !serviceDescription}
        onPress={() => void onPressNext()}>
        <Text>
          {!serviceDescription ? (
            <Trans>Connecting…</Trans>
          ) : (
            <Trans>Next</Trans>
          )}
        </Text>
      </PrimaryButton>
      <View style={[a.align_center, {marginTop: 4}]}>
        <TextLink
          testID="skipSendEmailButton"
          label={l`Already have a code?`}
          accessibilityHint={l`Opens the form to enter your reset code`}
          onPress={onEmailSent}>
          <Text>
            <Trans>Already have a code?</Trans>
          </Text>
        </TextLink>
      </View>
    </AuthScreen>
  )
}
