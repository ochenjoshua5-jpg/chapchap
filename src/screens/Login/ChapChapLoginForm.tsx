import {useCallback, useEffect, useRef, useState} from 'react'
import {Keyboard, ScrollView, TextInput, View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {
  clearSession,
  fetchSamplePosts,
  loadSession,
  signIn,
  signOut,
  signUp,
  storeSession,
  type ChapchapSession,
} from '#/chapchap-engine/auth-client'
import {SchoolPickerDialog} from './components/SchoolPickerDialog'
import {atoms as a, useTheme} from '#/alf'
import {useDialogControl} from '#/components/Dialog'
import * as Dialog from '#/components/Dialog'
import {Button} from '#/components/Button'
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
  const [session, setSession] = useState<ChapchapSession | null>(null)
  const [posts, setPosts] = useState<
    {id: string; body: string; created_at: string}[]
  >([])
  const [postsLoading, setPostsLoading] = useState(false)
  const schoolInputControl = useDialogControl()
  const emailRef = useRef<React.ComponentRef<typeof TextInput>>(null)
  const passwordRef = useRef<React.ComponentRef<typeof TextInput>>(null)

  useEffect(() => {
    let mounted = true
    void (async () => {
      const stored = await loadSession()
      if (mounted && stored) {
        setSession(stored)
        void fetchPosts(stored.accessToken)
      }
    })()
    return () => {
      mounted = false
    }
  }, [])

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

  const attempt = async (fn: () => Promise<ChapchapSession>) => {
    Keyboard.dismiss()
    setProcessing(true)
    setError('')
    try {
      const result = await fn()
      await storeSession(result)
      setSession(result)
      void fetchPosts(result.accessToken)
      onAuthSuccess()
    } catch (err) {
      setProcessing(false)
      setError(String(err))
    }
  }

  const onPressSignIn = useCallback(() => {
    void attempt(() => signIn({email, password}))
  }, [email, password])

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
    void attempt(() =>
      signUp({
        email,
        password,
        schoolId: selectedSchool.id,
        username,
        inviteCode: accessCode.trim(),
      }),
    )
  }, [selectedSchool, accessCode, username, email, password])

  const fetchPosts = useCallback(async (accessToken: string) => {
    setPostsLoading(true)
    try {
      const next = await fetchSamplePosts(accessToken, 50)
      setPosts(next)
    } catch {
      // Posts are optional on the login screen; keep the session.
    } finally {
      setPostsLoading(false)
    }
  }, [])

  const onPressLogout = useCallback(async () => {
    if (session) {
      try {
        await signOut(session.accessToken)
      } catch {
        // Ignore logout errors locally.
      }
    }
    await clearSession()
    setSession(null)
    setPosts([])
  }, [session])

  const handle = selectedSchool
    ? `${username}${selectedSchool.handle_suffix}`
    : ''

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
              {processing ? <Loader children={<></>} /> : <></>}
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
              label={
                selectedSchool
                  ? `School: ${selectedSchool.name}`
                  : 'Choose school'
              }
              children={<></>}
            />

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
              {processing ? <Loader children={<></>} /> : <></>}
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

        {session && (
          <View style={[a.mt_lg, a.gap_sm]}>
            <Text style={[a.font_semi_bold]}>
              <Trans>Signed in as {session.handle}</Trans>
            </Text>
            <Text style={[t.atoms.text_contrast_medium, a.text_sm]}>
              <Trans>Sample posts:</Trans>
            </Text>
            {postsLoading ? (
              <View style={a.py_sm}>
                <Loader />
              </View>
            ) : posts.length === 0 ? (
              <Text style={[t.atoms.text_contrast_medium, a.text_sm]}>
                <Trans>No sample posts yet.</Trans>
              </Text>
            ) : (
              <ScrollView
                style={a.w_full}
                contentContainerStyle={a.gap_sm}
                horizontal>
                {posts.map(post => (
                  <View
                    key={post.id}
                    style={[
                      a.px_sm,
                      a.py_xs,
                      a.rounded_sm,
                      t.atoms.bg_contrast_100,
                    ]}>
                    <Text style={[a.text_sm, a.font_medium]}>{post.body}</Text>
                    <Text style={[a.text_xs, t.atoms.text_contrast_medium]}>
                      {new Date(post.created_at).toLocaleString()}
                    </Text>
                  </View>
                ))}
              </ScrollView>
            )}
            <Button
              testID="chapchapLogoutButton"
              color="negative"
              size="small"
              onPress={onPressLogout}
              label={l`Log out`}
              children={<></>}
            />
          </View>
        )}

        <Button
          testID="chapchapBackButton"
          color="secondary"
          size="small"
          onPress={onPressBack}
          label={l`Back`}
          children={<></>}
        />
      </View>
    </ScrollView>
  )
}
