import {useEffect} from 'react'
import {ScrollView, View} from 'react-native'
import {Asset} from 'expo-asset'
import {Image} from 'expo-image'
import {BlurView} from 'expo-blur'
import {LinearGradient} from 'expo-linear-gradient'
import {useLingui} from '@lingui/react/macro'
import {Trans} from '@lingui/react/macro'

import {useSafeAreaInsets} from 'react-native-safe-area-context'

import {useHaptics} from '#/lib/haptics'
import {atoms as a, useBreakpoints, web} from '#/alf'
import {AuthLogo} from '#/components/auth/AuthLogo'
import {Button, ButtonText} from '#/components/Button'
import {InlineLinkText} from '#/components/Link'
import {Text} from '#/components/Typography'
import {IS_WEB} from '#/env'

const welcomeBackground = require('../../../../assets/chapchap/welcome-bg.webp')
const NAVY = '#0B1033'
const PURPLE = '#7B2FF7'

/**
 * First-run welcome and the two entry points into the existing ChapChap auth
 * flow. The locally bundled photo is cached before it is needed by navigation.
 */
export function NativeSplashScreen({
  onPressSignin,
  onPressCreateAccount,
  onPressExploreGuest,
}: {
  onPressSignin: () => void
  onPressCreateAccount: () => void
  onPressExploreGuest: () => void
}) {
  const {t: l} = useLingui()
  const insets = useSafeAreaInsets()
  const {gtPhone} = useBreakpoints()
  const haptics = useHaptics()

  useEffect(() => {
    void Asset.fromModule(welcomeBackground).downloadAsync()
  }, [])

  return (
    <View
      testID="welcomeScreen"
      style={[a.flex_1, a.w_full, {minHeight: IS_WEB ? '100dvh' : '100%'}]}>
      <Image
        source={welcomeBackground}
        contentFit="cover"
        contentPosition="top"
        accessibilityLabel={l`Four smiling students looking at a phone together`}
        accessibilityIgnoresInvertColors
        style={[a.absolute, a.inset_0]}
      />
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(255,255,255,0.18)', 'rgba(255,255,255,0)']}
        locations={[0, 1]}
        start={{x: 0.5, y: 0}}
        end={{x: 0.5, y: 0.28}}
        style={[a.absolute, a.inset_0]}
      />
      <LinearGradient
        pointerEvents="none"
        colors={[
          'rgba(11,16,51,0)',
          'rgba(11,16,51,0)',
          'rgba(11,16,51,0.55)',
          'rgba(11,16,51,0.92)',
          NAVY,
        ]}
        locations={[0, 0.38, 0.52, 0.66, 0.78]}
        start={{x: 0.5, y: 0}}
        end={{x: 0.5, y: 1}}
        style={[a.absolute, a.inset_0]}
      />
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(123,47,247,0.18)', 'rgba(123,47,247,0)']}
        locations={[0, 1]}
        start={{x: 0.5, y: 1}}
        end={{x: 0.5, y: 0}}
        style={[a.absolute, a.bottom_0, a.w_full, {height: 180}]}
      />

      <ScrollView
        style={[a.flex_1, a.w_full]}
        contentContainerStyle={[
          a.flex_grow,
          {paddingBottom: insets.bottom + 20},
        ]}
        showsVerticalScrollIndicator={false}
        bounces={false}>
        <View
          style={[
            a.flex_row,
            a.align_center,
            {gap: 12, paddingTop: insets.top + 22, paddingHorizontal: 24},
          ]}>
          <AuthLogo size={48} />
          <Text
            style={[
              a.text_md,
              a.font_semi_bold,
              {color: 'white', letterSpacing: 0.2},
            ]}>
            <Trans>Connect • Share • Belong</Trans>
          </Text>
        </View>

        <View style={[a.flex_1, {minHeight: 120}]} />

        <View
          testID="signinOrCreateAccount"
          style={[
            a.w_full,
            a.self_center,
            {maxWidth: 520, gap: 16, paddingHorizontal: 24},
          ]}>
          <View style={{gap: 8}}>
            <Text
              accessibilityRole="header"
              style={{
                color: 'white',
                fontSize: 30,
                fontWeight: '800',
                lineHeight: 36,
                letterSpacing: -0.6,
              }}>
              <Trans>
                Your school community in one{' '}
                <Text style={{color: '#D5BCFF'}}>app</Text>
              </Trans>
            </Text>
            <Text
              style={{
                color: 'rgba(255,255,255,0.9)',
                fontSize: 15,
                lineHeight: 21,
              }}>
              <Trans>Your school, all in one place.</Trans>
            </Text>
          </View>

          <Button
            testID="createAccountButton"
            onPress={() => {
              haptics.tap()
              onPressCreateAccount()
            }}
            label={l`Create account`}
            accessibilityHint={l`Opens the account creation sheet`}
            size="large"
            color="primary"
            style={{
              minHeight: 52,
              borderRadius: 16,
              backgroundColor: PURPLE,
              borderColor: PURPLE,
            }}>
            <ButtonText style={{color: 'white'}}>
              <Trans>Create account</Trans>
            </ButtonText>
          </Button>

          <Button
            testID="signInButton"
            onPress={() => {
              haptics.tap()
              onPressSignin()
            }}
            label={l`Sign in`}
            accessibilityHint={l`Opens the sign-in sheet`}
            size="large"
            style={{
              minHeight: 52,
              borderRadius: 16,
              borderWidth: 1.5,
              borderColor: 'rgba(255,255,255,0.6)',
              backgroundColor: 'rgba(11,16,51,0.35)',
              overflow: 'hidden',
            }}>
            <BlurView
              intensity={28}
              tint="dark"
              style={[a.absolute, a.inset_0]}
            />
            <ButtonText style={{color: 'white'}}>
              <Trans>Sign in</Trans>
            </ButtonText>
          </Button>

          <Button
            testID="welcomeModalGuestButton"
            onPress={() => {
              haptics.tap()
              onPressExploreGuest()
            }}
            label={l`Explore with school code`}
            accessibilityHint={l`Opens a read-only school-code sign-in form`}
            size="large"
            style={{
              minHeight: 52,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.45)',
              backgroundColor: 'rgba(11,16,51,0.24)',
            }}>
            <ButtonText style={{color: 'white'}}>
              <Trans>Explore with school code</Trans>
            </ButtonText>
          </Button>

          <Text
            style={{
              color: 'rgba(255,255,255,0.9)',
              fontSize: 12,
              lineHeight: 18,
              textAlign: 'center',
              marginTop: 2,
              ...(gtPhone ? {maxWidth: 440, alignSelf: 'center'} : {}),
            }}>
            <Trans>
              By continuing, you agree to our{' '}
              <InlineLinkText
                to="/support/tos"
                label={l`Terms of Service`}
                style={{color: 'white', textDecorationLine: 'underline'}}>
                Terms
              </InlineLinkText>
              {' and '}
              <InlineLinkText
                to="/support/privacy"
                label={l`Privacy Policy`}
                style={{color: 'white', textDecorationLine: 'underline'}}>
                Privacy Policy
              </InlineLinkText>
              .
            </Trans>
          </Text>
        </View>
      </ScrollView>
    </View>
  )
}
