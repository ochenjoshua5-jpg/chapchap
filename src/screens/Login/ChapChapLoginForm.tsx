import {useCallback, useRef, useState} from 'react'
import {Keyboard, ScrollView, TextInput, View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {signUp} from '#/chapchap-engine/auth-client'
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

type Mode = 'signin' | 'signup'

/**
 * ChapChap login form. Replaces the hosting-provider flow with a school picker
 * and access-code field for sign-up, and email/password for sign in. It talks
 * only to the configured Supabase project. Data and text only; layout follows
 * the existing LoginForm/FormContainer patterns.
 */
export function ChapChapLoginForm({
  onPressBack,
  onAuthSuccess,
}: {
  onPressBack: () => void
  onAuthSuccess: () => void
}) {
  const t = useTheme()
  const {t: l} = useLingui()
  const [mode, setMode] = useState<Mode>('signin')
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
  const schoolInputControl = useDialogControl()
  const emailRef = useRef<React.ComponentRef<typeof TextInput>>(null)
  const passwordRef = useRef<React.ComponentRef<typeof TextInput>>(null)

  const onSelectSchool = useCallback(
    (
      selection: {
        school: {id: string; name: string; handle_suffix: string}
        code: string
      } | null,
    ) => {
      if (selection) {
        setSelectedSchool(selection.school)
        setAccessCode(selection.code)
      }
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
  const {login} = useSessionApi()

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

  const onPressSignUp = useCallback(() => {
    if (
      !selectedSchool ||
      !accessCode.trim() ||
      !username ||
      !email ||
      !password
    ) {
      setError(
        l`School, access code, username, email and password are required`,
      )
      return
    }
    const identifier = email.trim()
    void attempt(async () => {
      // Create the account first, then enter it through the same session path
      // as sign-in. This form collects no birthdate, so it deliberately avoids
      // the signup flow that seeds birthdate/age-assurance state.
      await signUp({
        email: identifier,
        password,
        schoolId: selectedSchool.id,
        username,
        inviteCode: accessCode.trim(),
      })
      await login(
        {service: CHAPCHAP_SERVICE, identifier, password},
        'LoginForm',
      )
    })
  }, [attempt, selectedSchool, accessCode, username, email, password, login, l])

  const handle = selectedSchool
    ? `${username}${selectedSchool.handle_suffix}`
    : ''
  const chooseSchoolLabel = selectedSchool
    ? l`School: ${selectedSchool.name}`
    : l`Choose school`

  return (
    <ScrollView
      testID="chapchapLoginForm"
      style={a.flex_1}
      contentContainerStyle={a.gap_md}>
      <SchoolPickerDialog
        control={schoolInputControl}
        currentSchool={selectedSchool}
        currentCode={accessCode}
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
          </>
        ) : (
          <>
            <Text style={[a.text_3xl, a.font_semi_bold]}>
              <Trans>Create your ChapChap account</Trans>
            </Text>
            <Text style={[t.atoms.text_contrast_medium, a.text_md]}>
              <Trans>Your handle will be</Trans> <Text>{handle}</Text>
              <Trans>.</Trans>
            </Text>

            <TextField.LabelText>
              <Trans>Username</Trans>
            </TextField.LabelText>
            <TextField.Root>
              <TextField.Input
                testID="chapchapUsernameInput"
                autoCapitalize="none"
                autoCorrect={false}
                label="username"
                value={username}
                onChangeText={setUsername}
                editable={!processing}
              />
            </TextField.Root>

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
              <TextField.Input
                testID="chapchapAccessCodeInput"
                value={accessCode}
                onChangeText={setAccessCode}
                label="school access code"
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                editable={!processing}
              />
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
