import {useCallback, useRef, useState} from 'react'
import {Keyboard, ScrollView, TextInput, View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {requestPasswordReset, signUp} from '#/chapchap-engine/auth-client'
import {
  ACCESS_CODE_REQUIRED_MESSAGE,
  normalizeAccessCode,
} from '#/lib/accessCode'
import {AccessCodeField} from '#/components/forms/AccessCodeField'
import {SchoolPickerDialog} from './components/SchoolPickerDialog'
import {atoms as a, useTheme} from '#/alf'
import {CHAPCHAP_SERVICE} from '#/lib/constants'
import {useSessionApi} from '#/state/session'
import {useDialogControl} from '#/components/Dialog'
import * as Dialog from '#/components/Dialog'
import {Button, ButtonIcon, ButtonText} from '#/components/Button'
import * as TextField from '#/components/forms/TextField'
import {PasswordField} from '#/components/forms/PasswordField'
import {Text} from '#/components/Typography'
import {Loader} from '#/components/Loader'

type Mode = 'signin' | 'signup' | 'guest' | 'reset'

/**
 * Supabase's own minimum is 6, but a student's school account is worth more than
 * that; the signup form refuses anything shorter and says why.
 */
const MIN_PASSWORD_LENGTH = 8

/*
 * `palette.primary_500` is the button fill, not a text colour: as 13px text on
 * the dark surface it measured 3.97:1. The dark themes invert the primary ramp,
 * so the readable end is the high numbers there: `primary_600` is 6.2:1 on
 * white and `primary_700` is 7.5:1 on the dark surface.
 */
function linkColor(t: ReturnType<typeof useTheme>) {
  return t.scheme === 'light' ? t.palette.primary_600 : t.palette.primary_700
}

/** ChapChap usernames: letters, numbers and underscores; the school supplies the suffix. */
const USERNAME_PATTERN = /^[A-Za-z0-9_]+$/

/**
 * ChapChap login form. Replaces the hosting-provider flow with a school picker
 * and access-code field for sign-up, and email/password for sign in. It talks
 * only to the configured Supabase project. Data and text only; layout follows
 * the existing LoginForm/FormContainer patterns.
 */
export function ChapChapLoginForm({
  onPressBack,
  onAuthSuccess,
  initialMode = 'signin',
}: {
  onPressBack: () => void
  onAuthSuccess: () => void
  /** The logged-out "Create account" entry point opens straight into signup. */
  initialMode?: Mode
}) {
  const t = useTheme()
  const {t: l} = useLingui()
  const [mode, setMode] = useState<Mode>(initialMode)
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [username, setUsername] = useState('')
  const [selectedSchool, setSelectedSchool] = useState<{
    id: string
    name: string
    handle_suffix: string
  } | null>(null)
  /*
   * Stored exactly as typed; `normalizeAccessCode` is the only place that
   * trims or lowercases, and it runs where the code leaves the app.
   */
  const [accessCode, setAccessCode] = useState('')
  // Set when Supabase created the account but wants the email confirmed first.
  const [confirmEmailSentTo, setConfirmEmailSentTo] = useState<string | null>(
    null,
  )
  // Set once a password-reset email has been asked for.
  const [resetEmailSentTo, setResetEmailSentTo] = useState<string | null>(null)
  const schoolInputControl = useDialogControl()
  const emailRef = useRef<React.ComponentRef<typeof TextInput>>(null)
  const passwordRef = useRef<React.ComponentRef<typeof TextInput>>(null)

  const onSelectSchool = useCallback(
    (school: {id: string; name: string; handle_suffix: string}) => {
      setSelectedSchool(school)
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

  const attempt = useCallback(
    async (work: () => Promise<void>) => {
      Keyboard.dismiss()
      setProcessing(true)
      setError('')
      try {
        await work()
        onAuthSuccess()
        // The session provider re-renders into the signed-in shell; this form
        // unmounts, so `processing` is intentionally left on.
      } catch (err) {
        setProcessing(false)
        // Auth failures carry a student-facing message; show it as-is.
        setError(
          err instanceof Error && err.message
            ? err.message
            : l`Sign in failed. Try again.`,
        )
      }
    },
    [l, onAuthSuccess],
  )

  const onPressSignIn = useCallback(() => {
    const identifier = email.trim()
    void attempt(async () => {
      await login(
        {service: CHAPCHAP_SERVICE, identifier, password},
        'LoginForm',
      )
    })
  }, [attempt, email, password, login])

  /*
   * Guest entry: an anonymous session scoped by a school access code. The
   * database validates the code, so a rejection surfaces as the exact wording
   * `signInAsGuest` throws and no session is kept.
   */
  const onPressGuest = useCallback(() => {
    if (!selectedSchool) {
      setError(l`Choose your school`)
      return
    }
    if (!normalizeAccessCode(accessCode)) {
      setError(ACCESS_CODE_REQUIRED_MESSAGE)
      return
    }
    void attempt(async () => {
      // Untouched: the engine normalises it on the way to the grant RPC.
      await loginAsGuest(
        {schoolId: selectedSchool.id, code: accessCode},
        'LoginForm',
      )
    })
  }, [attempt, selectedSchool, accessCode, loginAsGuest, l])

  const onPressSendReset = useCallback(() => {
    const identifier = email.trim()
    if (!identifier) {
      setError(l`Enter your email address.`)
      return
    }
    void attempt(async () => {
      await requestPasswordReset(identifier)
      setProcessing(false)
      setResetEmailSentTo(identifier)
    })
  }, [attempt, email, l])

  const onPressSignUp = useCallback(() => {
    const usernamePart = username.trim()
    if (!selectedSchool) {
      setError(l`Choose your school`)
      return
    }
    if (!normalizeAccessCode(accessCode)) {
      setError(ACCESS_CODE_REQUIRED_MESSAGE)
      return
    }
    if (!usernamePart || !email || !password) {
      setError(l`Username, email and password are required`)
      return
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(
        l`Your password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
      )
      return
    }
    if (!USERNAME_PATTERN.test(usernamePart)) {
      setError(l`Usernames can use letters, numbers and underscores only.`)
      return
    }
    const identifier = email.trim()
    void attempt(async () => {
      // Create the account first, then enter it through the same session path
      // as sign-in. This form collects no birthdate, so it deliberately avoids
      // the signup flow that seeds birthdate/age-assurance state.
      const result = await signUp({
        email: identifier,
        password,
        schoolId: selectedSchool.id,
        username: usernamePart,
        // Untouched: signUp normalises it once, on the way out.
        inviteCode: accessCode,
      })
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
  }, [attempt, selectedSchool, accessCode, username, email, password, login, l])

  const usernamePart = username.trim()
  const usernameIsValid =
    usernamePart.length > 0 && USERNAME_PATTERN.test(usernamePart)
  const handle = selectedSchool
    ? `${usernamePart || l`username`}${selectedSchool.handle_suffix}`
    : ''
  const chooseSchoolLabel = selectedSchool
    ? l`School: ${selectedSchool.name}`
    : l`Choose school`

  /*
   * Supabase created the account but will not issue a session until the email
   * is confirmed. That is a normal signup outcome, so it gets its own screen
   * rather than an error banner over a form the student cannot use yet.
   */
  if (confirmEmailSentTo) {
    return (
      <ScrollView
        testID="chapchapCheckEmailScreen"
        style={a.flex_1}
        contentContainerStyle={[a.gap_md, a.py_lg]}>
        <Text style={[a.text_3xl, a.font_semi_bold]}>
          <Trans>Check your email</Trans>
        </Text>
        <Text style={[t.atoms.text_contrast_medium, a.text_md]}>
          <Trans>
            We sent a confirmation link to {confirmEmailSentTo}. Confirm your
            email, then sign in.
          </Trans>
        </Text>
        <Button
          testID="chapchapCheckEmailSignInButton"
          color="primary"
          size="large"
          onPress={() => {
            setConfirmEmailSentTo(null)
            setPassword('')
            setMode('signin')
          }}
          label={l`Back to sign in`}>
          <ButtonText>
            <Trans>Back to sign in</Trans>
          </ButtonText>
        </Button>
      </ScrollView>
    )
  }

  /*
   * A reset email has gone out. Same shape as the confirmation screen: not an
   * error, and the form the student cannot use yet is not shown behind it.
   */
  if (resetEmailSentTo) {
    return (
      <ScrollView
        testID="chapchapResetSentScreen"
        style={a.flex_1}
        contentContainerStyle={[a.gap_md, a.py_lg]}>
        <Text style={[a.text_3xl, a.font_semi_bold]}>
          <Trans>Check your email</Trans>
        </Text>
        <Text style={[t.atoms.text_contrast_medium, a.text_md]}>
          <Trans>
            We sent a password reset link to {resetEmailSentTo}. Open it to
            choose a new password.
          </Trans>
        </Text>
        <Button
          testID="chapchapResetSentBackButton"
          color="secondary"
          size="large"
          onPress={() => {
            setResetEmailSentTo(null)
            setPassword('')
            setMode('signin')
          }}
          label={l`Back to sign in`}>
          <ButtonText>
            <Trans>Back to sign in</Trans>
          </ButtonText>
        </Button>
      </ScrollView>
    )
  }

  return (
    <ScrollView
      testID="chapchapLoginForm"
      style={a.flex_1}
      contentContainerStyle={a.gap_md}>
      <SchoolPickerDialog
        control={schoolInputControl}
        currentSchool={selectedSchool}
        onSelect={onSelectSchool}
      />
      <View style={[a.gap_md, a.w_full]}>
        {mode === 'signin' ? (
          <>
            <Text style={[a.text_3xl, a.font_semi_bold]}>
              <Trans>Sign in to ChapChap</Trans>
            </Text>
            <Text style={[t.atoms.text_contrast_medium, a.text_md]}>
              <Trans>Enter your ChapChap email and password.</Trans>
            </Text>

            <TextField.LabelText>
              <Trans>Email</Trans>
            </TextField.LabelText>
            <TextField.Root>
              <TextField.Input
                testID="chapchapEmailInput"
                inputRef={emailRef}
                autoCapitalize="none"
                autoComplete="email"
                autoCorrect={false}
                keyboardType="email-address"
                label="Email address"
                returnKeyType="next"
                value={email}
                onChangeText={setEmail}
                onSubmitEditing={() => passwordRef.current?.focus()}
                blurOnSubmit={false}
                editable={!processing}
              />
            </TextField.Root>

            <TextField.LabelText>
              <Trans>Password</Trans>
            </TextField.LabelText>
            <PasswordField
              label={l`Password`}
              testID="chapchapPasswordInput"
              inputRef={passwordRef}
              value={password}
              onChangeText={setPassword}
              onSubmitEditing={onPressSignIn}
              blurOnSubmit={false}
              editable={!processing}
            />

            <Text style={[a.text_sm, t.atoms.text_contrast_medium]}>
              <Text
                testID="chapchapForgotPasswordLink"
                onPress={() => {
                  setError('')
                  setMode('reset')
                }}
                style={[a.text_sm, {color: linkColor(t)}]}>
                <Trans>Forgot password?</Trans>
              </Text>
            </Text>

            <Button
              testID="chapchapSignInButton"
              color="primary"
              size="large"
              disabled={processing}
              onPress={onPressSignIn}
              label={processing ? l`Signing in…` : l`Sign in`}>
              <ButtonText>
                <Trans>Sign in</Trans>
              </ButtonText>
              {processing && <ButtonIcon icon={Loader} />}
            </Button>

            <Text style={[a.text_sm, t.atoms.text_contrast_medium, a.mt_md]}>
              <Trans>New to ChapChap?</Trans>{' '}
              <Text
                onPress={() => setMode('signup')}
                style={[a.text_sm, {color: linkColor(t)}]}>
                <Trans>Create account</Trans>
              </Text>
            </Text>

            <Button
              testID="chapchapBrowseAsGuestButton"
              color="secondary"
              size="large"
              disabled={processing}
              onPress={() => {
                setError('')
                setPassword('')
                setMode('guest')
              }}
              label={l`Explore with school code`}>
              <ButtonText>
                <Trans>Explore with school code</Trans>
              </ButtonText>
            </Button>
          </>
        ) : mode === 'reset' ? (
          <>
            <Text style={[a.text_3xl, a.font_semi_bold]}>
              <Trans>Reset your password</Trans>
            </Text>
            <Text style={[t.atoms.text_contrast_medium, a.text_md]}>
              <Trans>
                Enter the email you signed up with and we'll send you a link to
                choose a new password.
              </Trans>
            </Text>

            <TextField.LabelText>
              <Trans>Email</Trans>
            </TextField.LabelText>
            <TextField.Root>
              <TextField.Input
                testID="chapchapResetEmailInput"
                autoCapitalize="none"
                autoComplete="email"
                autoCorrect={false}
                keyboardType="email-address"
                label="Email address"
                value={email}
                onChangeText={setEmail}
                onSubmitEditing={onPressSendReset}
                editable={!processing}
              />
            </TextField.Root>

            <Button
              testID="chapchapSendResetButton"
              color="primary"
              size="large"
              disabled={processing}
              onPress={onPressSendReset}
              label={processing ? l`Sending…` : l`Send reset link`}>
              <ButtonText>
                <Trans>Send reset link</Trans>
              </ButtonText>
              {processing && <ButtonIcon icon={Loader} />}
            </Button>

            <Text style={[a.text_sm, t.atoms.text_contrast_medium, a.mt_md]}>
              <Text
                testID="chapchapResetBackToSignInLink"
                onPress={() => {
                  setError('')
                  setMode('signin')
                }}
                style={[a.text_sm, {color: linkColor(t)}]}>
                <Trans>Back to sign in</Trans>
              </Text>
            </Text>
          </>
        ) : mode === 'signup' ? (
          <>
            <Text style={[a.text_3xl, a.font_semi_bold]}>
              <Trans>Create your ChapChap account</Trans>
            </Text>
            {selectedSchool && (
              <Text style={[t.atoms.text_contrast_medium, a.text_md]}>
                <Trans>Your handle will be</Trans> <Text>@{handle}</Text>
              </Text>
            )}

            <TextField.LabelText>
              <Trans>Username</Trans>
            </TextField.LabelText>
            <TextField.Root
              isInvalid={usernamePart.length > 0 && !usernameIsValid}>
              <TextField.Input
                testID="chapchapUsernameInput"
                autoCapitalize="none"
                autoCorrect={false}
                label="username"
                value={username}
                onChangeText={setUsername}
                editable={!processing}
              />
              {selectedSchool && (
                <TextField.SuffixText label={selectedSchool.handle_suffix}>
                  {selectedSchool.handle_suffix}
                </TextField.SuffixText>
              )}
            </TextField.Root>
            <Text style={[t.atoms.text_contrast_medium, a.text_xs]}>
              <Trans>Letters, numbers and underscores only.</Trans>
            </Text>

            <TextField.LabelText>
              <Trans>Email</Trans>
            </TextField.LabelText>
            <TextField.Root>
              <TextField.Input
                testID="chapchapSignupEmailInput"
                autoCapitalize="none"
                autoComplete="email"
                autoCorrect={false}
                keyboardType="email-address"
                label="Email address"
                value={email}
                onChangeText={setEmail}
                editable={!processing}
              />
            </TextField.Root>

            <TextField.LabelText>
              <Trans>Password</Trans>
            </TextField.LabelText>
            <PasswordField
              label={l`Password`}
              testID="chapchapSignupPasswordInput"
              value={password}
              onChangeText={setPassword}
              editable={!processing}
            />

            <Button
              testID="chapchapChooseSchoolButton"
              color="secondary"
              size="large"
              disabled={processing}
              onPress={openSchoolPicker}
              label={chooseSchoolLabel}>
              <ButtonText>{chooseSchoolLabel}</ButtonText>
            </Button>

            <AccessCodeField
              testID="chapchapAccessCodeInput"
              value={accessCode}
              onChangeText={setAccessCode}
              disabled={processing}
              onSubmitEditing={onPressSignUp}
            />

            <Button
              testID="chapchapSignUpButton"
              color="primary"
              size="large"
              disabled={processing}
              onPress={onPressSignUp}
              label={processing ? l`Creating account…` : l`Create account`}>
              <ButtonText>
                <Trans>Create account</Trans>
              </ButtonText>
              {processing && <ButtonIcon icon={Loader} />}
            </Button>

            <Text style={[a.text_sm, t.atoms.text_contrast_medium, a.mt_md]}>
              <Trans>Already have an account?</Trans>{' '}
              <Text
                onPress={() => setMode('signin')}
                style={[a.text_sm, {color: linkColor(t)}]}>
                <Trans>Sign in</Trans>
              </Text>
            </Text>
          </>
        ) : (
          <>
            <Text style={[a.text_3xl, a.font_semi_bold]}>
              <Trans>Explore with school code</Trans>
            </Text>
            <Text style={[t.atoms.text_contrast_medium, a.text_md]}>
              <Trans>
                Read your school's feed without an account. You can create one
                whenever you want to post, reply or follow.
              </Trans>
            </Text>

            <Button
              testID="chapchapGuestChooseSchoolButton"
              color="secondary"
              size="large"
              disabled={processing}
              onPress={openSchoolPicker}
              label={chooseSchoolLabel}>
              <ButtonText>{chooseSchoolLabel}</ButtonText>
            </Button>

            <AccessCodeField
              testID="chapchapGuestAccessCodeInput"
              value={accessCode}
              onChangeText={setAccessCode}
              disabled={processing}
              onSubmitEditing={onPressGuest}
            />

            <Button
              testID="chapchapGuestContinueButton"
              color="primary"
              size="large"
              disabled={processing}
              onPress={onPressGuest}
              label={processing ? l`Opening…` : l`Continue as guest`}>
              <ButtonText>
                <Trans>Continue as guest</Trans>
              </ButtonText>
              {processing && <ButtonIcon icon={Loader} />}
            </Button>

            <Text style={[a.text_sm, t.atoms.text_contrast_medium, a.mt_md]}>
              <Trans>Already have an account?</Trans>{' '}
              <Text
                onPress={() => {
                  setError('')
                  setMode('signin')
                }}
                style={[a.text_sm, {color: linkColor(t)}]}>
                <Trans>Sign in</Trans>
              </Text>
            </Text>
          </>
        )}

        {error && (
          <View style={a.mt_sm}>
            <Text
              style={[
                a.text_sm,
                a.leading_snug,
                {color: t.palette.negative_500},
              ]}>
              {error}
            </Text>
          </View>
        )}

        <Button
          testID="chapchapBackButton"
          color="secondary"
          size="small"
          onPress={onPressBack}
          label={l`Back`}>
          <ButtonText>
            <Trans>Back</Trans>
          </ButtonText>
        </Button>
      </View>
    </ScrollView>
  )
}
