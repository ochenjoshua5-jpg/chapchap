import {useCallback, useRef, useState} from 'react'
import {Keyboard, ScrollView, TextInput, View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {signUp} from '#/chapchap-engine/auth-client'
import {SchoolPickerDialog} from './components/SchoolPickerDialog'
import {atoms as a, tokens, useTheme} from '#/alf'
import {CHAPCHAP_SERVICE} from '#/lib/constants'
import {useSessionApi} from '#/state/session'
import {useDialogControl} from '#/components/Dialog'
import * as Dialog from '#/components/Dialog'
import {Button, ButtonIcon, ButtonText} from '#/components/Button'
import * as TextField from '#/components/forms/TextField'
import {PasswordField} from '#/components/forms/PasswordField'
import {Eye_Stroke2_Corner0_Rounded as EyeIcon} from '#/components/icons/Eye'
import {EyeSlash_Stroke2_Corner0_Rounded as EyeSlashIcon} from '#/components/icons/EyeSlash'
import {Key_Stroke2_Corner2_Rounded as KeyIcon} from '#/components/icons/Key'
import {Text} from '#/components/Typography'
import {Loader} from '#/components/Loader'

type Mode = 'signin' | 'signup' | 'guest'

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
  const [accessCode, setAccessCode] = useState('')
  // The access code is typed in the open; the toggle hides it.
  const [revealAccessCode, setRevealAccessCode] = useState(true)
  // Set when Supabase created the account but wants the email confirmed first.
  const [confirmEmailSentTo, setConfirmEmailSentTo] = useState<string | null>(
    null,
  )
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
    if (!selectedSchool || !accessCode.trim()) {
      setError(l`Choose your school and enter its access code`)
      return
    }
    void attempt(async () => {
      await loginAsGuest(
        {schoolId: selectedSchool.id, code: accessCode.trim()},
        'LoginForm',
      )
    })
  }, [attempt, selectedSchool, accessCode, loginAsGuest, l])

  const onPressSignUp = useCallback(() => {
    const usernamePart = username.trim()
    if (
      !selectedSchool ||
      !accessCode.trim() ||
      !usernamePart ||
      !email ||
      !password
    ) {
      setError(
        l`School, access code, username, email and password are required`,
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
        inviteCode: accessCode.trim(),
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
                style={[a.text_sm, {color: t.palette.primary_500}]}>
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
              label={l`Browse as a guest`}>
              <ButtonText>
                <Trans>Browse as a guest</Trans>
              </ButtonText>
            </Button>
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

            <TextField.LabelText>
              <Trans>Access code</Trans>
            </TextField.LabelText>
            <TextField.Root>
              <TextField.Icon icon={KeyIcon} />
              <TextField.Input
                testID="chapchapAccessCodeInput"
                value={accessCode}
                onChangeText={setAccessCode}
                label="school access code"
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry={!revealAccessCode}
                editable={!processing}
              />
              <View
                style={[a.z_10, a.pl_sm, {marginRight: tokens.space.xs * -1}]}>
                <Button
                  testID="chapchapRevealAccessCodeButton"
                  onPress={() => setRevealAccessCode(v => !v)}
                  label={
                    revealAccessCode ? l`Hide access code` : l`Show access code`
                  }
                  color="secondary"
                  size="small"
                  shape="round"
                  style={[a.bg_transparent]}
                  hitSlop={tokens.space.sm}>
                  {revealAccessCode ? (
                    <EyeSlashIcon
                      size="md"
                      style={[t.atoms.text_contrast_medium]}
                    />
                  ) : (
                    <EyeIcon size="md" style={[t.atoms.text_contrast_medium]} />
                  )}
                </Button>
              </View>
            </TextField.Root>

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
                style={[a.text_sm, {color: t.palette.primary_500}]}>
                <Trans>Sign in</Trans>
              </Text>
            </Text>
          </>
        ) : (
          <>
            <Text style={[a.text_3xl, a.font_semi_bold]}>
              <Trans>Browse as a guest</Trans>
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

            <TextField.LabelText>
              <Trans>Access code</Trans>
            </TextField.LabelText>
            <TextField.Root>
              <TextField.Icon icon={KeyIcon} />
              <TextField.Input
                testID="chapchapGuestAccessCodeInput"
                value={accessCode}
                onChangeText={setAccessCode}
                label="school access code"
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry={!revealAccessCode}
                editable={!processing}
              />
            </TextField.Root>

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
                style={[a.text_sm, {color: t.palette.primary_500}]}>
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
