import {useEffect, useRef, useState} from 'react'
import {KeyboardAvoidingView} from 'react-native-keyboard-controller'
import Animated, {FadeIn, LayoutAnimationConfig} from 'react-native-reanimated'
import {useLingui} from '@lingui/react/macro'

import {
  parsePasswordRecoveryUrl,
  removePasswordRecoveryUrlParams,
} from '#/chapchap-engine/auth-client'
import {CHAPCHAP_SERVICE} from '#/lib/constants'
import {logger} from '#/logger'
import {useServiceQuery} from '#/state/queries/service'
import {type SessionAccount, useSession} from '#/state/session'
import {useLoggedOutView} from '#/state/shell/logged-out'
import {LoggedOutLayout} from '#/view/com/util/layouts/LoggedOutLayout'
import {LoginForm} from '#/screens/Login/LoginForm'
import {PasswordUpdatedForm} from '#/screens/Login/PasswordUpdatedForm'
import {SetNewPasswordForm} from '#/screens/Login/SetNewPasswordForm'
import {atoms as a, native} from '#/alf'
import {ScreenTransition} from '#/components/ScreenTransition'
import {useAnalytics} from '#/analytics'
import {IS_WEB} from '#/env'
import {ChooseAccountForm} from './ChooseAccountForm'
import * as AuthLayout from './components/AuthLayout'
import {AuthLayoutNavigationContext} from './components/AuthLayout/context'

enum Forms {
  Login,
  ChooseAccount,
  SetNewPassword,
  PasswordUpdated,
}

const OrderedForms = [
  Forms.ChooseAccount,
  Forms.Login,
  Forms.SetNewPassword,
  Forms.PasswordUpdated,
] as const

export const Login = ({
  onPressBack,
  onPressCreateAccount,
  initialMode = 'signin',
  initialRecovery,
  onRecoveryHandled,
}: {
  onPressBack: () => void
  onPressCreateAccount: () => void
  /**
   * Opens the ChapChap form on the signup side ("Create account" uses it) or
   * on its guest side ("Explore with school code" uses that).
   */
  initialMode?: 'signin' | 'signup' | 'guest'
  initialRecovery?: {accessToken?: string; hasLinkError: boolean}
  onRecoveryHandled?: () => void
}) => {
  const {t: l} = useLingui()
  const failedAttemptCountRef = useRef(0)
  const [startTime] = useState(() => Date.now())

  const {accounts} = useSession()
  const {requestedAccountSwitchTo} = useLoggedOutView()
  const requestedAccount = accounts.find(
    acc => acc.did === requestedAccountSwitchTo,
  )

  const [error, setError] = useState('')
  const [recoveryToken, setRecoveryToken] = useState(
    initialRecovery?.accessToken,
  )
  const [serviceUrl, setServiceUrl] = useState(
    requestedAccount?.service || CHAPCHAP_SERVICE,
  )
  const [initialHandle, setInitialHandle] = useState(
    requestedAccount?.handle || '',
  )
  const [initialEmail, setInitialEmail] = useState(
    requestedAccount?.email || '',
  )
  const [currentForm, setCurrentForm] = useState<Forms>(
    initialRecovery
      ? Forms.SetNewPassword
      : requestedAccount
        ? Forms.Login
        : accounts.length
          ? Forms.ChooseAccount
          : Forms.Login,
  )
  const [screenTransitionDirection, setScreenTransitionDirection] = useState<
    'Forward' | 'Backward'
  >('Forward')
  // Mirrors ChapChapLoginForm's internal mode so the web desktop side panel
  // stays in sync when the user moves to "Forgot password?" / guest / etc.
  const [loginMode, setLoginMode] = useState<
    'signin' | 'signup' | 'guest' | 'reset'
  >(initialMode)

  const ax = useAnalytics()
  const {
    data: serviceDescription,
    error: serviceError,
    refetch: refetchService,
  } = useServiceQuery(serviceUrl)

  const onSelectAccount = (account?: SessionAccount) => {
    if (account?.service) {
      setServiceUrl(account.service)
    }
    setInitialHandle(account?.handle || '')
    setInitialEmail(account?.email || '')
    gotoForm(Forms.Login)
  }

  const gotoForm = (form: Forms) => {
    setError('')
    const index = OrderedForms.indexOf(currentForm)
    const nextIndex = OrderedForms.indexOf(form)
    setScreenTransitionDirection(index < nextIndex ? 'Forward' : 'Backward')
    setCurrentForm(form)
  }

  useEffect(() => {
    if (serviceError) {
      setError(
        l`Unable to contact your service. Please check your Internet connection.`,
      )
      logger.warn(`Failed to fetch service description for ${serviceUrl}`, {
        error: String(serviceError),
      })
      ax.metric('signin:hostingProviderFailedResolution', {})
    } else {
      setError('')
    }
  }, [serviceError, serviceUrl, l, ax])

  const handlePressBack = () => {
    onPressBack()
    setScreenTransitionDirection('Backward')
    ax.metric('signin:backPressed', {
      failedAttemptsCount: failedAttemptCountRef.current,
    })
  }

  useEffect(() => {
    const callback =
      IS_WEB && typeof window !== 'undefined'
        ? parsePasswordRecoveryUrl(window.location.href)
        : initialRecovery
          ? {
              isRecovery: true,
              accessToken: initialRecovery.accessToken,
              hasLinkError: initialRecovery.hasLinkError,
            }
          : undefined
    if (!callback?.isRecovery) return

    setRecoveryToken(callback.accessToken)
    setError(
      callback.accessToken && !callback.hasLinkError
        ? ''
        : l`This password reset link is invalid or expired. Request a new one.`,
    )
    setCurrentForm(Forms.SetNewPassword)
    if (IS_WEB && typeof window !== 'undefined') {
      window.history.replaceState(
        null,
        '',
        removePasswordRecoveryUrlParams(window.location.href),
      )
    }
    onRecoveryHandled?.()
  }, [l, initialRecovery, onRecoveryHandled])

  const onAttemptSuccess = () => {
    ax.metric('signin:success', {
      isUsingCustomProvider: serviceUrl !== CHAPCHAP_SERVICE,
      timeTakenSeconds: Math.round((Date.now() - startTime) / 1000),
      failedAttemptsCount: failedAttemptCountRef.current,
    })
  }

  const onAttemptFailed = () => {
    failedAttemptCountRef.current += 1
  }

  let content = null
  let title = ''
  let description = ''
  let goBack = null

  switch (currentForm) {
    case Forms.Login:
      title =
        loginMode === 'signup'
          ? l`Create your account`
          : loginMode === 'guest'
            ? l`Explore your school`
            : loginMode === 'reset'
              ? l`Reset your password`
              : l`Welcome back`
      description =
        loginMode === 'signup'
          ? l`Join your school's feed. It takes a minute.`
          : loginMode === 'guest'
            ? l`Read your school's feed without an account. Create one whenever you want to post, reply or follow.`
            : loginMode === 'reset'
              ? l`Enter the email you signed up with and we'll send you a reset link.`
              : l`Sign in to ChapChap with your school account.`
      goBack = () => {
        // If the user moved to a sub-screen inside the form (forgot password,
        // guest, or switched between sign-in/create), the back arrow returns to
        // the form's starting mode instead of leaving the whole screen.
        if (loginMode !== initialMode) {
          setLoginMode(initialMode)
          return
        }
        return accounts.length
          ? gotoForm(Forms.ChooseAccount)
          : handlePressBack()
      }
      content = (
        <LoginForm
          initialMode={initialMode}
          mode={loginMode}
          error={error}
          serviceUrl={serviceUrl}
          serviceDescription={serviceDescription}
          initialHandle={initialHandle}
          initialEmail={initialEmail}
          setError={setError}
          onAttemptFailed={onAttemptFailed}
          onAttemptSuccess={onAttemptSuccess}
          setServiceUrl={setServiceUrl}
          onPressBack={goBack}
          onPressRetryConnect={() => void refetchService()}
          onPressCreateAccount={onPressCreateAccount}
          onAuthModeChange={setLoginMode}
        />
      )
      break
    case Forms.ChooseAccount:
      title = l`Sign in`
      description = l`Select from an existing account`
      goBack = handlePressBack
      content = (
        <ChooseAccountForm
          onSelectAccount={onSelectAccount}
          onPressBack={goBack}
        />
      )
      break
    case Forms.SetNewPassword:
      title = l`Set new password`
      description = l`Choose a new password for your account.`
      goBack = () => {
        setRecoveryToken(undefined)
        setLoginMode('reset')
        gotoForm(Forms.Login)
      }
      content = (
        <SetNewPasswordForm
          error={error}
          recoveryToken={recoveryToken}
          setError={setError}
          onRequestAnotherLink={goBack}
          onPasswordSet={() => {
            setRecoveryToken(undefined)
            gotoForm(Forms.PasswordUpdated)
          }}
        />
      )
      break
    case Forms.PasswordUpdated:
      title = l`Password updated`
      description = l`You can now sign in with your new password.`
      content = (
        <PasswordUpdatedForm onPressNext={() => gotoForm(Forms.Login)} />
      )
      break
  }

  const navigation = goBack ? {goBack} : null

  return (
    <AuthLayoutNavigationContext value={navigation}>
      <Animated.View style={a.flex_1} entering={native(FadeIn.duration(90))}>
        <KeyboardAvoidingView
          testID="signIn"
          behavior="padding"
          style={a.flex_1}
          automaticOffset>
          <AuthLayout.Header.Outer>
            <AuthLayout.Header.BackButton testID="chapchapBackButton" />
            <AuthLayout.Header.Content />
            <AuthLayout.Header.Slot />
          </AuthLayout.Header.Outer>
          <LoggedOutLayout
            leadin=""
            title={title}
            description={description}
            scrollable
            ownScroll>
            <LayoutAnimationConfig skipEntering>
              <ScreenTransition
                key={currentForm}
                direction={screenTransitionDirection}
                style={a.flex_1}>
                {content}
              </ScreenTransition>
            </LayoutAnimationConfig>
          </LoggedOutLayout>
        </KeyboardAvoidingView>
      </Animated.View>
    </AuthLayoutNavigationContext>
  )
}
