import {useCallback, useEffect, useState} from 'react'
import {useWindowDimensions, View} from 'react-native'
import {useSafeAreaInsets} from 'react-native-safe-area-context'
import {BlurView} from 'expo-blur'
import {useLingui} from '@lingui/react/macro'
import {useQueryClient} from '@tanstack/react-query'

import {PressableScale} from '#/lib/custom-animations/PressableScale'
import {STALE} from '#/state/queries'
import {profilesQueryKey} from '#/state/queries/profile'
import {useAppviewClient, useSession} from '#/state/session'
import {useSetActiveLanding} from '#/state/shell/landing'
import {
  useLoggedOutView,
  useLoggedOutViewControls,
} from '#/state/shell/logged-out'
import {useEnableMinimalShellMode} from '#/state/shell/minimal-mode'
import {ErrorBoundary} from '#/view/com/util/ErrorBoundary'
import {Login} from '#/screens/Login'
import {JoinRequest} from '#/screens/Messages/JoinRequest'
import {LandingScreen} from '#/screens/StarterPack/StarterPackLandingScreen'
import {
  ThemeProvider as AlfThemeProvider,
  atoms as a,
  native,
  tokens,
  useTheme,
  web,
} from '#/alf'
import {
  Outer as DialogOuter,
  ScrollableInner as DialogInner,
  useDialogControl,
} from '#/components/Dialog'
import {Button, ButtonIcon} from '#/components/Button'
import {TimesLarge_Stroke2_Corner0_Rounded as XIcon} from '#/components/icons/Times'
import {useAnalytics} from '#/analytics'
import {app} from '#/lexicons'
import {NativeSplashScreen} from './NativeSplashScreen'
import {WelcomeAuthSheetContent} from './WelcomeAuthSheetContent'
import {SplashScreen} from './SplashScreen'

enum ScreenState {
  S_LoginOrCreateAccount,
  S_Login,
  S_CreateAccount,
  S_Guest,
  S_StarterPack,
  S_GroupChatJoinRequest,
}
export {ScreenState as LoggedOutScreenState}

function getInitialScreenState(requestedAccountSwitchTo?: string): ScreenState {
  switch (requestedAccountSwitchTo) {
    case 'new':
      return ScreenState.S_CreateAccount
    case 'guest':
      return ScreenState.S_Guest
    case 'starterpack':
      return ScreenState.S_StarterPack
    case 'groupchat':
      return ScreenState.S_GroupChatJoinRequest
    case undefined:
      return ScreenState.S_LoginOrCreateAccount
    default:
      // DID or other string = login with that account
      return ScreenState.S_Login
  }
}

export function LoggedOut({onDismiss}: {onDismiss?: () => void}) {
  const {t: l} = useLingui()
  const ax = useAnalytics()
  const t = useTheme()
  const insets = useSafeAreaInsets()
  useEnableMinimalShellMode()
  const {requestedAccountSwitchTo, passwordRecovery} = useLoggedOutView()
  const initialScreenState = getInitialScreenState(requestedAccountSwitchTo)
  const [screenState, setScreenState] =
    useState<ScreenState>(initialScreenState)
  const [authSheetMode, setAuthSheetMode] = useState<
    'signin' | 'signup' | 'guest'
  >('signin')
  const authSheetControl = useDialogControl()
  const {height: windowHeight} = useWindowDimensions()
  const {clearPasswordRecovery, clearRequestedAccount} =
    useLoggedOutViewControls()
  const setActiveLanding = useSetActiveLanding()

  const queryClient = useQueryClient()
  const {accounts} = useSession()
  const client = useAppviewClient()
  useEffect(() => {
    const actors = accounts.map(acc => acc.did)
    if (actors.length === 0) return
    void queryClient.prefetchQuery({
      queryKey: profilesQueryKey(actors),
      staleTime: STALE.MINUTES.FIVE,
      queryFn: async () => {
        return await client.call(app.bsky.actor.getProfiles, {actors})
      },
    })
  }, [accounts, client, queryClient])

  /*
   * The welcome sheet renders above this view rather than remounting it, so its
   * "Create account" / "Sign in" buttons arrive as a change to
   * `requestedAccountSwitchTo`. Without this the press closed the sheet and
   * left the visitor on the same screen.
   */
  useEffect(() => {
    if (!requestedAccountSwitchTo) return
    setScreenState(getInitialScreenState(requestedAccountSwitchTo))
  }, [requestedAccountSwitchTo])

  const isWelcomeEntry =
    initialScreenState === ScreenState.S_LoginOrCreateAccount
  const authSheetHeight = Math.max(
    0,
    Math.min(
      windowHeight - insets.top - insets.bottom,
      windowHeight * 0.9,
      780,
    ),
  )

  const openAuthSheet = useCallback(
    (mode: 'signin' | 'signup' | 'guest') => {
      setAuthSheetMode(mode)
      authSheetControl.open()
    },
    [authSheetControl],
  )

  const closeAuthSheet = useCallback(() => {
    authSheetControl.close(() => {
      setScreenState(ScreenState.S_LoginOrCreateAccount)
    })
  }, [authSheetControl])

  const onPressDismiss = useCallback(() => {
    if (onDismiss) {
      onDismiss()
    }
    clearRequestedAccount()
    // Clear landing context when user dismisses the modal
    setActiveLanding(undefined)
  }, [clearRequestedAccount, onDismiss, setActiveLanding])

  /*
   * Back from the login or create-account step. Where it returns depends on how
   * the view was entered:
   * - Entered on the splash or a landing screen (Starter Pack, group chat
   *   invite): return there, i.e. the screen the user actually saw first.
   * - Dropped directly onto login/create-account (e.g. tapping "Create
   *   account" elsewhere in the app): there is no preceding screen in this
   *   view, so dismiss it. Fall back to the splash when the view cannot be
   *   dismissed (native with no session), since that is its natural root.
   */
  const onPressBack = useCallback(() => {
    if (
      initialScreenState === ScreenState.S_Login ||
      initialScreenState === ScreenState.S_CreateAccount ||
      initialScreenState === ScreenState.S_Guest
    ) {
      if (onDismiss) {
        onPressDismiss()
      } else {
        setScreenState(ScreenState.S_LoginOrCreateAccount)
      }
    } else {
      setScreenState(initialScreenState)
    }
  }, [initialScreenState, onDismiss, onPressDismiss])

  return (
    <View
      testID="noSessionView"
      style={[
        a.util_screen_outer,
        t.atoms.bg,
        {
          paddingTop: isWelcomeEntry ? 0 : insets.top,
          paddingBottom: isWelcomeEntry ? 0 : insets.bottom,
        },
      ]}>
      <ErrorBoundary>
        {onDismiss && screenState === ScreenState.S_LoginOrCreateAccount ? (
          <Button
            label={l`Go back`}
            variant="solid"
            color="secondary_inverted"
            size="small"
            shape="round"
            PressableComponent={native(PressableScale)}
            style={[
              a.absolute,
              {
                top: insets.top + tokens.space.xl,
                right: insets.right + tokens.space.xl,
                zIndex: 100,
              },
            ]}
            onPress={onPressDismiss}>
            <ButtonIcon icon={XIcon} />
          </Button>
        ) : null}

        {screenState === ScreenState.S_StarterPack ? (
          <LandingScreen setScreenState={setScreenState} />
        ) : screenState === ScreenState.S_GroupChatJoinRequest ? (
          <JoinRequest setScreenState={setScreenState} />
        ) : screenState === ScreenState.S_LoginOrCreateAccount ? (
          isWelcomeEntry ? (
            <NativeSplashScreen
              onPressSignin={() => {
                openAuthSheet('signin')
                ax.metric('splash:signInPressed', {})
              }}
              onPressCreateAccount={() => {
                openAuthSheet('signup')
                ax.metric('splash:createAccountPressed', {})
              }}
              onPressExploreGuest={() => openAuthSheet('guest')}
            />
          ) : (
            <SplashScreen
              onPressSignin={() => {
                setScreenState(ScreenState.S_Login)
                ax.metric('splash:signInPressed', {})
              }}
              onPressCreateAccount={() => {
                setScreenState(ScreenState.S_CreateAccount)
                ax.metric('splash:createAccountPressed', {})
              }}
              onPressExploreGuest={() => setScreenState(ScreenState.S_Guest)}
            />
          )
        ) : undefined}
        {screenState === ScreenState.S_Login && !isWelcomeEntry ? (
          <Login
            onPressBack={onPressBack}
            onPressCreateAccount={() => {
              setScreenState(ScreenState.S_CreateAccount)
            }}
            initialRecovery={passwordRecovery}
            onRecoveryHandled={clearPasswordRecovery}
          />
        ) : undefined}
        {screenState === ScreenState.S_Guest ? (
          // Read-only entry: the same form, opened on its guest side. The school
          // access code is exchanged for a guest grant by migration 009.
          <Login
            onPressBack={onPressBack}
            onPressCreateAccount={() =>
              setScreenState(ScreenState.S_CreateAccount)
            }
            initialMode="guest"
            initialRecovery={passwordRecovery}
            onRecoveryHandled={clearPasswordRecovery}
          />
        ) : undefined}
        {screenState === ScreenState.S_CreateAccount && !isWelcomeEntry ? (
          <Login
            onPressBack={onPressBack}
            onPressCreateAccount={() =>
              setScreenState(ScreenState.S_CreateAccount)
            }
            initialMode="signup"
            initialRecovery={passwordRecovery}
            onRecoveryHandled={clearPasswordRecovery}
          />
        ) : undefined}

        {isWelcomeEntry ? (
          <DialogOuter
            control={authSheetControl}
            nativeOptions={{backgroundColor: 'transparent'}}
            webOptions={{alignCenter: true}}
            onClose={() => setScreenState(ScreenState.S_LoginOrCreateAccount)}>
            <DialogInner
              label={l`Sign in, create account, or explore with a school code`}
              style={[
                a.w_full,
                a.overflow_hidden,
                {
                  backgroundColor: 'rgba(11,16,51,0.92)',
                  borderColor: 'rgba(255,255,255,0.22)',
                  borderRadius: 16,
                },
                web({maxWidth: 520, maxHeight: '90dvh'}),
              ]}
              contentContainerStyle={[a.p_0, {flexGrow: 1}]}>
              <WelcomeAuthSheetContent
                height={authSheetHeight}
                onDismiss={closeAuthSheet}>
                <View
                  testID="welcomeAuthSheet"
                  style={[a.flex_1, a.w_full, a.overflow_hidden]}
                  accessibilityViewIsModal>
                  <View pointerEvents="none" style={[a.absolute, a.inset_0]}>
                    <BlurView intensity={38} tint="dark" style={[a.flex_1]} />
                  </View>
                  <AlfThemeProvider theme="dark">
                    <View
                      style={[
                        a.flex_1,
                        {backgroundColor: 'rgba(11,16,51,0.72)'},
                      ]}>
                      <Login
                        key={authSheetMode}
                        onPressBack={closeAuthSheet}
                        onPressCreateAccount={() => {
                          setAuthSheetMode('signup')
                        }}
                        initialMode={authSheetMode}
                        initialRecovery={passwordRecovery}
                        onRecoveryHandled={clearPasswordRecovery}
                      />
                    </View>
                  </AlfThemeProvider>
                </View>
              </WelcomeAuthSheetContent>
            </DialogInner>
          </DialogOuter>
        ) : null}
      </ErrorBoundary>
    </View>
  )
}
