import {useCallback, useEffect, useRef, useState} from 'react'
import {Keyboard, TextInput, View} from 'react-native'
import * as ExpoLinking from 'expo-linking'
import {Trans, useLingui} from '@lingui/react/macro'

import {requestPasswordReset, signUp} from '#/chapchap-engine/auth-client'
import {
  ACCESS_CODE_REQUIRED_MESSAGE,
  normalizeAccessCode,
} from '#/lib/accessCode'
import {
  AuthField,
  AuthPasswordField,
  AuthScreen,
  AuthSelectField,
  OrDivider,
  PrimaryButton,
  SecondaryButton,
  TextLink,
  authTokens,
} from '#/components/auth'
import {Button, ButtonText} from '#/components/Button'
import {SchoolPickerDialog} from './components/SchoolPickerDialog'
import {atoms as a, useTheme} from '#/alf'
import {CHAPCHAP_SERVICE} from '#/lib/constants'
import {isValidSchoolUsername, normalizeSchoolUsername} from '#/lib/username'
import {useSessionApi} from '#/state/session'
import {useDialogControl} from '#/components/Dialog'
import {At_Stroke2_Corner0_Rounded as AtIcon} from '#/components/icons/At'
import {Envelope_Stroke2_Corner0_Rounded as EnvelopeIcon} from '#/components/icons/Envelope'
import {Key_Stroke2_Corner2_Rounded as KeyIcon} from '#/components/icons/Key'
import {Text} from '#/components/Typography'
import {IS_WEB} from '#/env'

type Mode = 'signin' | 'signup' | 'guest' | 'reset'

/**
 * Supabase's own minimum is 6, but a student's school account is worth more than
 * that; the signup form refuses anything shorter and says why.
 */
const MIN_PASSWORD_LENGTH = 8

/** Deliberately loose: enough to catch a typo, not a spec lecture. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

type FieldErrors = Partial<
  Record<'username' | 'email' | 'password' | 'school' | 'code', string>
>

/**
 * ChapChap login form.
 *
 * Layout lives in the shared auth components (`AuthScreen`, `AuthField`,
 * `AuthSelectField`, `PrimaryButton`, ...), so this file only decides *what* is
 * on each of the four screens and *when* something is wrong. Spacing, control
 * heights, radii and colours are not set here - they are set once, in
 * `src/components/auth`.
 */
export function ChapChapLoginForm({
  onAuthSuccess,
  initialMode = 'signin',
  initialEmail = '',
  mode: controlledMode,
  onModeChange,
}: {
  /** Kept for compatibility: the header's back arrow is the one way back. */
  onPressBack: () => void
  onAuthSuccess: () => void
  /** The logged-out "Create account" entry point opens straight into signup. */
  initialMode?: Mode
  initialEmail?: string
  /** Controlled mode (used by the login shell so the back arrow can return). */
  mode?: Mode
  /** Lets the shell keep its side-panel title in sync with internal mode. */
  onModeChange?: (mode: Mode) => void
}) {
  const t = useTheme()
  const {t: l} = useLingui()
  const [internalMode, setInternalMode] = useState<Mode>(initialMode)
  const mode = controlledMode ?? internalMode
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState('')
  const [errorCode, setErrorCode] = useState<string | undefined>()
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [email, setEmail] = useState(initialEmail)
  const [password, setPassword] = useState('')
  const [username, setUsername] = useState('')
  const [selectedSchool, setSelectedSchool] = useState<{
    id: string
    name: string
    handle_suffix: string
  } | null>(null)
  const goToMode = useCallback(
    (next: Mode) => {
      setInternalMode(next)
      onModeChange?.(next)
    },
    [onModeChange],
  )

  // When the shell's top back arrow returns the form to its starting mode,
  // clear any "check your email" confirmation screen so it doesn't trap the user.
  useEffect(() => {
    if (controlledMode === initialMode) {
      setConfirmEmailSentTo(null)
      setResetEmailSentTo(null)
      setError('')
      setErrorCode(undefined)
      setFieldErrors({})
    }
  }, [controlledMode, initialMode])
  /*
   * Stored exactly as typed; `normalizeAccessCode` is the only place that
   * trims or lowercases, and it runs where the code leaves the app.
   */
  const [accessCode, setAccessCode] = useState('')
  const [accessCodeStatus, setAccessCodeStatus] = useState<
    'idle' | 'checking' | 'accepted' | 'rejected'
  >('idle')
  const accessCodeStatusRef = useRef(accessCodeStatus)
  const updateAccessCodeStatus = useCallback(
    (status: typeof accessCodeStatus) => {
      accessCodeStatusRef.current = status
      setAccessCodeStatus(status)
    },
    [],
  )
  // Set when Supabase created the account but wants the email confirmed first.
  const [confirmEmailSentTo, setConfirmEmailSentTo] = useState<string | null>(
    null,
  )
  // Set once a password-reset email has been asked for.
  const [resetEmailSentTo, setResetEmailSentTo] = useState<string | null>(null)
  const schoolInputControl = useDialogControl()
  const emailRef = useRef<React.ComponentRef<typeof TextInput>>(null)
  const passwordRef = useRef<React.ComponentRef<typeof TextInput>>(null)
  const usernameRef = useRef<React.ComponentRef<typeof TextInput>>(null)
  const codeRef = useRef<React.ComponentRef<typeof TextInput>>(null)

  useEffect(() => {
    if (!initialEmail) return
    setEmail(initialEmail)
    passwordRef.current?.focus()
  }, [initialEmail])

  const onSelectSchool = useCallback(
    (school: {id: string; name: string; handle_suffix: string}) => {
      setSelectedSchool(school)
      setFieldErrors(prev => ({...prev, school: undefined}))
    },
    [],
  )

  const openSchoolPicker = useCallback(() => {
    schoolInputControl.open()
  }, [schoolInputControl])

  /*
   * Signing in has to go through the app's session layer, not a local
   * AsyncStorage copy: `login` builds the real bundle and dispatches
   * `switched-to-account`, which is what moves the app off this screen and into
   * the signed-in shell, and what makes the session survive a reload.
   */
  const {login, loginAsGuest} = useSessionApi()

  const clearFormError = useCallback(() => {
    setError('')
    setErrorCode(undefined)
  }, [])

  const clearError = useCallback(
    (field: keyof FieldErrors) => {
      setFieldErrors(prev =>
        prev[field] ? {...prev, [field]: undefined} : prev,
      )
      clearFormError()
    },
    [clearFormError],
  )

  const switchToSignIn = useCallback(() => {
    clearFormError()
    setFieldErrors({})
    goToMode('signin')
  }, [clearFormError, goToMode])

  const attempt = useCallback(
    async (work: () => Promise<void>) => {
      Keyboard.dismiss()
      setProcessing(true)
      clearFormError()
      try {
        await work()
        onAuthSuccess()
        // The session provider re-renders into the signed-in shell; this form
        // unmounts, so `processing` is intentionally left on.
      } catch (err) {
        setProcessing(false)
        if (accessCodeStatusRef.current === 'checking') {
          updateAccessCodeStatus('rejected')
        }
        const code =
          err instanceof Error && 'code' in err && typeof err.code === 'string'
            ? err.code
            : undefined
        // Auth failures carry a student-facing message and a stable code when
        // the screen has a specific follow-up action for that failure.
        setError(
          code === 'Timeout'
            ? l`Couldn't reach ChapChap. Check your connection and try again.`
            : code === 'AccessCodeWrong' || code === 'InvalidAccessCode'
              ? l`That school access code was not accepted. Check it and try again.`
              : err instanceof Error && err.message
                ? err.message
                : l`Sign in failed. Try again.`,
        )
        setErrorCode(code)
      }
    },
    [clearFormError, l, onAuthSuccess, updateAccessCodeStatus],
  )

  /*
   * Inline validation. Every rule returns the sentence a student needs, in the
   * field it belongs to, instead of one banner at the bottom of the form that
   * does not say which box is wrong.
   */
  const validateEmail = useCallback(
    (value: string, required: string): string | undefined => {
      const trimmed = value.trim()
      if (!trimmed) return required
      if (!EMAIL_PATTERN.test(trimmed)) return l`Enter a valid email address.`
      return undefined
    },
    [l],
  )

  const onPressSignIn = useCallback(() => {
    const identifier = email.trim()
    const next: FieldErrors = {}
    const emailError = identifier ? undefined : l`Enter your email address.`
    if (emailError) next.email = emailError
    if (!password) next.password = l`Enter your password.`
    if (next.email || next.password) {
      setFieldErrors(next)
      ;(next.email ? emailRef : passwordRef).current?.focus()
      return
    }
    void attempt(async () => {
      await login(
        {service: CHAPCHAP_SERVICE, identifier, password},
        'LoginForm',
      )
    })
  }, [attempt, email, password, login, l])

  /*
   * Guest entry: an anonymous session scoped by a school access code. The
   * database validates the code, so a rejection surfaces as the exact wording
   * `signInAsGuest` throws and no session is kept.
   */
  const onPressGuest = useCallback(() => {
    const next: FieldErrors = {}
    if (!selectedSchool) next.school = l`Choose your school.`
    if (!normalizeAccessCode(accessCode)) {
      next.code = ACCESS_CODE_REQUIRED_MESSAGE
    }
    if (next.school || next.code) {
      setFieldErrors(next)
      if (next.code) codeRef.current?.focus()
      return
    }
    updateAccessCodeStatus('checking')
    void attempt(async () => {
      // Untouched: the engine normalises it on the way to the grant RPC.
      await loginAsGuest(
        {schoolId: selectedSchool!.id, code: accessCode},
        'LoginForm',
      )
      updateAccessCodeStatus('accepted')
    })
  }, [
    attempt,
    selectedSchool,
    accessCode,
    loginAsGuest,
    updateAccessCodeStatus,
    l,
  ])

  const onPressSendReset = useCallback(() => {
    const identifier = email.trim()
    const emailError = validateEmail(
      email,
      l`Enter the email you signed up with.`,
    )
    if (emailError) {
      setFieldErrors({email: emailError})
      emailRef.current?.focus()
      return
    }
    void attempt(async () => {
      const redirectTo =
        IS_WEB && typeof window !== 'undefined'
          ? window.location.origin
          : ExpoLinking.createURL('intent/password-recovery', {
              isTripleSlashed: true,
            })
      await requestPasswordReset(identifier, redirectTo)
      setProcessing(false)
      setResetEmailSentTo(identifier)
    })
  }, [attempt, email, validateEmail, l])

  const onPressSignUp = useCallback(() => {
    const usernamePart = normalizeSchoolUsername(username)
    const next: FieldErrors = {}
    const usernameError = !usernamePart
      ? l`Choose a username.`
      : !isValidSchoolUsername(usernamePart)
        ? l`Use a username with up to 63 letters, numbers and hyphens.`
        : undefined
    if (usernameError) next.username = usernameError
    next.email = validateEmail(email, l`Enter your email address.`)
    const passwordError = !password
      ? l`Choose a password.`
      : password.length < MIN_PASSWORD_LENGTH
        ? l`Use at least ${MIN_PASSWORD_LENGTH} characters.`
        : undefined
    if (passwordError) next.password = passwordError
    if (!selectedSchool) next.school = l`Choose your school.`
    if (!normalizeAccessCode(accessCode)) {
      next.code = ACCESS_CODE_REQUIRED_MESSAGE
    }
    if (
      next.username ||
      next.email ||
      next.password ||
      next.school ||
      next.code
    ) {
      setFieldErrors(next)
      if (next.username) usernameRef.current?.focus()
      else if (next.email) emailRef.current?.focus()
      else if (next.password) passwordRef.current?.focus()
      else if (next.code) codeRef.current?.focus()
      return
    }
    const identifier = email.trim()
    updateAccessCodeStatus('checking')
    void attempt(async () => {
      // Create the account first, then enter it through the same session path
      // as sign-in. This form collects no birthdate, so it deliberately avoids
      // the signup flow that seeds birthdate/age-assurance state.
      const result = await signUp({
        email: identifier,
        password,
        schoolId: selectedSchool!.id,
        username: usernamePart,
        // Untouched: signUp normalises it once, on the way out.
        inviteCode: accessCode,
      })
      updateAccessCodeStatus('accepted')
      if (result.status === 'confirm-email') {
        // Not an error: the account exists and Supabase wants the address
        // confirmed before it will issue a session.
        setProcessing(false)
        setConfirmEmailSentTo(identifier)
        return
      }
      await login(
        {service: CHAPCHAP_SERVICE, identifier, password},
        'LoginForm',
      )
    })
  }, [
    attempt,
    selectedSchool,
    accessCode,
    username,
    email,
    password,
    login,
    validateEmail,
    updateAccessCodeStatus,
    l,
  ])

  const usernamePart = normalizeSchoolUsername(username)
  const handle = selectedSchool
    ? `${usernamePart || l`username`}${selectedSchool.handle_suffix}`
    : ''

  /*
   * Supabase created the account but will not issue a session until the email
   * is confirmed. That is a normal signup outcome, so it gets its own screen
   * rather than an error banner over a form the student cannot use yet.
   */
  if (confirmEmailSentTo) {
    return (
      <AuthScreen
        testID="chapchapCheckEmailScreen"
        centerContent
        title={l`Check your email`}
        subtitle={l`We sent a confirmation link to ${confirmEmailSentTo}. Open it, then sign in.`}>
        <PrimaryButton
          testID="chapchapCheckEmailSignInButton"
          label={l`Back to sign in`}
          onPress={() => {
            setConfirmEmailSentTo(null)
            setPassword('')
            goToMode('signin')
          }}>
          <Trans>Back to sign in</Trans>
        </PrimaryButton>
      </AuthScreen>
    )
  }

  /*
   * A reset email has gone out. Same shape as the confirmation screen: not an
   * error, and the form the student cannot use yet is not shown behind it.
   */
  if (resetEmailSentTo) {
    return (
      <AuthScreen
        testID="chapchapResetSentScreen"
        centerContent
        title={l`Check your email`}
        subtitle={l`We sent a password reset link to ${resetEmailSentTo}. Open it to choose a new password.`}>
        <PrimaryButton
          testID="chapchapResetSentBackButton"
          label={l`Back to sign in`}
          onPress={() => {
            setResetEmailSentTo(null)
            setPassword('')
            goToMode('signin')
          }}>
          <Trans>Back to sign in</Trans>
        </PrimaryButton>
      </AuthScreen>
    )
  }

  return (
    <>
      <SchoolPickerDialog
        control={schoolInputControl}
        currentSchool={selectedSchool}
        onSelect={onSelectSchool}
      />
      {mode === 'signin' ? (
        <AuthScreen
          testID="chapchapLoginForm"
          centerContent
          title={l`Welcome back`}
          subtitle={l`Sign in to ChapChap with your school account.`}>
          <AuthField
            testID="chapchapEmailInput"
            inputRef={emailRef}
            label={l`Email`}
            icon={EnvelopeIcon}
            placeholder="you@example.com"
            autoCapitalize="none"
            autoComplete="email"
            autoCorrect={false}
            keyboardType="email-address"
            returnKeyType="next"
            value={email}
            error={fieldErrors.email}
            onChangeText={value => {
              setEmail(value)
              clearError('email')
            }}
            onSubmitEditing={() => passwordRef.current?.focus()}
            blurOnSubmit={false}
            editable={!processing}
          />
          <View style={{gap: 8}}>
            <AuthPasswordField
              label={l`Password`}
              testID="chapchapPasswordInput"
              inputRef={passwordRef}
              value={password}
              autoComplete="current-password"
              returnKeyType="done"
              error={fieldErrors.password}
              onChangeText={value => {
                setPassword(value)
                clearError('password')
              }}
              onSubmitEditing={onPressSignIn}
              blurOnSubmit={false}
              editable={!processing}
            />
            <View style={[a.flex_row, a.justify_end]}>
              <TextLink
                testID="chapchapForgotPasswordLink"
                label={l`Forgot password`}
                onPress={() => {
                  clearFormError()
                  setFieldErrors({})
                  goToMode('reset')
                }}>
                <Trans>Forgot password?</Trans>
              </TextLink>
            </View>
          </View>

          {error ? <FormError message={error} /> : null}

          <PrimaryButton
            testID="chapchapSignInButton"
            label={l`Sign in`}
            loading={processing}
            disabled={processing}
            onPress={onPressSignIn}>
            <Trans>Sign in</Trans>
          </PrimaryButton>

          <View style={{gap: 16, marginTop: 4}}>
            <OrDivider label={l`or`} />
            <SecondaryButton
              testID="chapchapBrowseAsGuestButton"
              label={l`Explore with school code`}
              disabled={processing}
              onPress={() => {
                clearFormError()
                setFieldErrors({})
                setPassword('')
                goToMode('guest')
              }}>
              <Trans>Explore with school code</Trans>
            </SecondaryButton>
            <View
              style={[a.flex_row, a.justify_center, a.align_center, {gap: 6}]}>
              <Text style={[authTokens.label, t.atoms.text_contrast_medium]}>
                <Trans>New to ChapChap?</Trans>
              </Text>
              <TextLink
                testID="chapchapCreateAccountLink"
                label={l`Create account`}
                onPress={() => {
                  clearFormError()
                  setFieldErrors({})
                  goToMode('signup')
                }}>
                <Trans>Create account</Trans>
              </TextLink>
            </View>
          </View>
        </AuthScreen>
      ) : mode === 'reset' ? (
        <AuthScreen
          testID="chapchapResetScreen"
          centerContent
          title={l`Reset your password`}
          subtitle={l`Enter the email you signed up with and we'll send you a link to choose a new password.`}>
          <AuthField
            testID="chapchapResetEmailInput"
            inputRef={emailRef}
            label={l`Email`}
            icon={EnvelopeIcon}
            placeholder="you@example.com"
            autoCapitalize="none"
            autoComplete="email"
            autoCorrect={false}
            keyboardType="email-address"
            value={email}
            error={fieldErrors.email}
            onChangeText={value => {
              setEmail(value)
              clearError('email')
            }}
            onSubmitEditing={onPressSendReset}
            editable={!processing}
          />

          {error ? <FormError message={error} /> : null}

          <PrimaryButton
            testID="chapchapSendResetButton"
            label={l`Send reset link`}
            loading={processing}
            disabled={processing}
            onPress={onPressSendReset}>
            <Trans>Send reset link</Trans>
          </PrimaryButton>
        </AuthScreen>
      ) : mode === 'signup' ? (
        <AuthScreen
          testID="chapchapLoginForm"
          title={l`Create your account`}
          subtitle={l`Join your school's feed. It takes a minute.`}>
          <AuthField
            testID="chapchapUsernameInput"
            inputRef={usernameRef}
            label={l`Username`}
            icon={AtIcon}
            placeholder="e.g. joshua"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="next"
            value={username}
            error={fieldErrors.username}
            hint={
              selectedSchool
                ? l`You'll be @${handle}`
                : l`Letters, numbers and hyphens.`
            }
            onChangeText={value => {
              setUsername(value)
              clearError('username')
            }}
            onSubmitEditing={() => emailRef.current?.focus()}
            blurOnSubmit={false}
            editable={!processing}
          />
          <AuthField
            testID="chapchapSignupEmailInput"
            inputRef={emailRef}
            label={l`Email`}
            icon={EnvelopeIcon}
            placeholder="you@example.com"
            autoCapitalize="none"
            autoComplete="email"
            autoCorrect={false}
            keyboardType="email-address"
            returnKeyType="next"
            value={email}
            error={fieldErrors.email}
            onChangeText={value => {
              setEmail(value)
              clearError('email')
            }}
            onSubmitEditing={() => passwordRef.current?.focus()}
            blurOnSubmit={false}
            editable={!processing}
          />
          <AuthPasswordField
            label={l`Password`}
            testID="chapchapSignupPasswordInput"
            inputRef={passwordRef}
            value={password}
            autoComplete="new-password"
            returnKeyType="next"
            error={fieldErrors.password}
            hint={l`At least ${MIN_PASSWORD_LENGTH} characters.`}
            onChangeText={value => {
              setPassword(value)
              clearError('password')
            }}
            onSubmitEditing={() => codeRef.current?.focus()}
            blurOnSubmit={false}
            editable={!processing}
          />

          <AuthSelectField
            testID="chapchapChooseSchoolButton"
            label={l`School`}
            value={selectedSchool?.name}
            placeholder={l`Choose your school`}
            error={fieldErrors.school}
            disabled={processing}
            onPress={openSchoolPicker}
          />

          <AuthField
            testID="chapchapAccessCodeInput"
            inputRef={codeRef}
            label={l`Access code`}
            icon={KeyIcon}
            revealable
            value={accessCode}
            error={fieldErrors.code}
            hint={l`Ask your school for your code.`}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onChangeText={value => {
              setAccessCode(value)
              updateAccessCodeStatus('idle')
              clearError('code')
            }}
            onSubmitEditing={onPressSignUp}
            editable={!processing}
          />
          <AccessCodeStatus status={accessCodeStatus} />

          {error ? (
            <FormError
              message={error}
              actionLabel={
                errorCode === 'AccountExists' ? l`Sign in instead` : undefined
              }
              actionTestID="chapchapSignInInsteadButton"
              onAction={
                errorCode === 'AccountExists' ? switchToSignIn : undefined
              }
            />
          ) : null}

          <PrimaryButton
            testID="chapchapSignUpButton"
            label={l`Create account`}
            loading={processing}
            disabled={processing}
            onPress={onPressSignUp}>
            <Trans>Create account</Trans>
          </PrimaryButton>

          <View
            style={[a.flex_row, a.justify_center, a.align_center, {gap: 6}]}>
            <Text style={[authTokens.label, t.atoms.text_contrast_medium]}>
              <Trans>Already have an account?</Trans>
            </Text>
            <TextLink
              testID="chapchapSignInLink"
              label={l`Sign in`}
              onPress={switchToSignIn}>
              <Trans>Sign in</Trans>
            </TextLink>
          </View>
        </AuthScreen>
      ) : (
        <AuthScreen
          testID="chapchapGuestScreen"
          centerContent
          title={l`Explore your school`}
          subtitle={l`Read your school's feed without an account. Create one whenever you want to post, reply or follow.`}>
          <AuthSelectField
            testID="chapchapGuestChooseSchoolButton"
            label={l`School`}
            value={selectedSchool?.name}
            placeholder={l`Choose your school`}
            error={fieldErrors.school}
            disabled={processing}
            onPress={openSchoolPicker}
          />

          <AuthField
            testID="chapchapGuestAccessCodeInput"
            inputRef={codeRef}
            label={l`Access code`}
            icon={KeyIcon}
            revealable
            value={accessCode}
            error={fieldErrors.code}
            hint={l`Ask your school for your code.`}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onChangeText={value => {
              setAccessCode(value)
              updateAccessCodeStatus('idle')
              clearError('code')
            }}
            onSubmitEditing={onPressGuest}
            editable={!processing}
          />
          <AccessCodeStatus status={accessCodeStatus} />

          {error ? <FormError message={error} /> : null}

          <PrimaryButton
            testID="chapchapGuestContinueButton"
            label={l`Continue as guest`}
            loading={processing}
            disabled={processing}
            onPress={onPressGuest}>
            <Trans>Continue as guest</Trans>
          </PrimaryButton>

          <View
            style={[a.flex_row, a.justify_center, a.align_center, {gap: 6}]}>
            <Text style={[authTokens.label, t.atoms.text_contrast_medium]}>
              <Trans>Already have an account?</Trans>
            </Text>
            <TextLink
              testID="chapchapGuestSignInLink"
              label={l`Sign in`}
              onPress={switchToSignIn}>
              <Trans>Sign in</Trans>
            </TextLink>
          </View>
        </AuthScreen>
      )}
    </>
  )
}

function AccessCodeStatus({
  status,
}: {
  status: 'idle' | 'checking' | 'accepted' | 'rejected'
}) {
  const {t: l} = useLingui()
  const t = useTheme()
  if (status === 'idle') return null
  const message =
    status === 'checking'
      ? l`Checking school code…`
      : status === 'accepted'
        ? l`School code accepted.`
        : l`School code not accepted.`
  return (
    <Text
      accessibilityLiveRegion="polite"
      style={[authTokens.hint, t.atoms.text_contrast_medium]}>
      {message}
    </Text>
  )
}

/**
 * Server-side failures (wrong password, refused access code, no connection).
 * One box, above the action that failed, announced to screen readers.
 */
function FormError({
  message,
  actionLabel,
  actionTestID,
  onAction,
}: {
  message: string
  actionLabel?: string
  actionTestID?: string
  onAction?: () => void
}) {
  const t = useTheme()

  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
      style={[
        a.flex_row,
        a.align_start,
        {gap: 8, padding: 12, borderRadius: authTokens.controlRadius},
        {
          backgroundColor: t.palette.negative_25,
          borderWidth: 1,
          borderColor: t.palette.negative_200,
        },
      ]}>
      <View style={[a.flex_1, {gap: 4}]}>
        <Text style={[authTokens.hint, {color: t.palette.negative_500}]}>
          {message}
        </Text>
        {actionLabel && onAction ? (
          <Button
            testID={actionTestID}
            label={actionLabel}
            color="primary_subtle"
            size="small"
            shape="rectangular"
            onPress={onAction}
            style={{
              alignSelf: 'flex-start',
              paddingHorizontal: 10,
              paddingVertical: 4,
            }}>
            <ButtonText>
              <Trans>Sign in instead</Trans>
            </ButtonText>
          </Button>
        ) : null}
      </View>
    </View>
  )
}
