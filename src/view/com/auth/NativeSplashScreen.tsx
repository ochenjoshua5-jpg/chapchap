import {useMemo} from 'react'
import {View} from 'react-native'
import Animated, {FadeIn, FadeOut} from 'react-native-reanimated'
import {BlurView} from 'expo-blur'
import {LinearGradient} from 'expo-linear-gradient'
import {msg} from '@lingui/core/macro'
import {useLingui} from '@lingui/react'
import {Trans} from '@lingui/react/macro'

import {useHaptics} from '#/lib/haptics'
import {atoms as a, useBreakpoints, useTheme} from '#/alf'
import {AuthLogo} from '#/components/auth/AuthLogo'
import {Button, ButtonText} from '#/components/Button'
import {Text} from '#/components/Typography'

export function NativeSplashScreen({
  onPressSignin,
  onPressCreateAccount,
}: {
  onPressSignin: () => void
  onPressCreateAccount: () => void
}) {
  const t = useTheme()
  const {gtPhone} = useBreakpoints()
  const {_} = useLingui()
  const isDarkMode = t.name !== 'light'

  const haptics = useHaptics()

  const styles = useMemo(() => {
    const logoFill = isDarkMode ? 'white' : t.palette.primary_500
    return {
      logoFill,
      logoShadow: isDarkMode
        ? [
            {
              shadowColor: logoFill,
              shadowRadius: 8,
              shadowOpacity: 0.5,
              shadowOffset: {
                width: 0,
                height: 0,
              },
            },
          ]
        : [],
    }
  }, [t, isDarkMode])

  return (
    <>
      <View style={[a.absolute, a.inset_0]} pointerEvents="none">
        <LinearGradient
          colors={
            isDarkMode
              ? ['#0A0915', '#151428', '#101A24']
              : ['#FCFBFF', '#F0EAFB', '#F4FBFF']
          }
          locations={[0, 0.62, 1]}
          start={{x: 0, y: 0}}
          end={{x: 1, y: 1}}
          style={[a.absolute, a.inset_0]}
        />
        <View
          style={{
            position: 'absolute',
            top: '14%',
            right: -135,
            width: 340,
            height: 340,
            borderRadius: 170,
            backgroundColor: isDarkMode
              ? 'rgba(86, 53, 181, 0.16)'
              : 'rgba(86, 53, 181, 0.07)',
          }}
        />
        <View
          style={{
            position: 'absolute',
            bottom: '24%',
            left: -155,
            width: 360,
            height: 360,
            borderRadius: 180,
            backgroundColor: isDarkMode
              ? 'rgba(45, 231, 211, 0.06)'
              : 'rgba(45, 231, 211, 0.08)',
          }}
        />
      </View>

      <Animated.View
        entering={FadeIn.duration(90)}
        exiting={FadeOut.duration(90)}
        style={[a.flex_1]}>
        <View
          style={[a.justify_center, a.align_center, {gap: 10, paddingTop: 46}]}>
          <AuthLogo size={72} />
          <Text
            style={[
              a.text_4xl,
              a.font_bold,
              {color: styles.logoFill, letterSpacing: -0.5},
              styles.logoShadow,
            ]}>
            ChapChap
          </Text>
        </View>

        <View style={[a.flex_1]} />

        <View
          testID="signinOrCreateAccount"
          style={[
            a.px_5xl,
            a.gap_md,
            gtPhone ? a.pb_xl : a.pb_sm,
            gtPhone && [a.w_full, a.self_center, {maxWidth: 600}],
          ]}>
          <Button
            testID="createAccountButton"
            onPress={() => {
              onPressCreateAccount()
              haptics.tap()
            }}
            label={_(msg`Create new account`)}
            accessibilityHint={_(
              msg`Opens flow to create a new ChapChap account`,
            )}
            size="large"
            color={isDarkMode ? 'secondary_inverted' : 'secondary'}
            style={[
              {
                shadowColor: t.palette.black,
                shadowRadius: 8,
                shadowOpacity: 0.1,
                shadowOffset: {
                  width: 0,
                  height: 5,
                },
                elevation: 16,
              },
            ]}>
            <ButtonText>
              <Trans>Create account</Trans>
            </ButtonText>
          </Button>

          <Button
            testID="signInButton"
            onPress={() => {
              onPressSignin()
              haptics.tap()
            }}
            label={_(msg`Sign in`)}
            accessibilityHint={_(
              msg`Opens flow to sign in to your existing ChapChap account`,
            )}
            size="large"
            style={[
              a.overflow_hidden,
              {backgroundColor: 'rgba(0, 0, 0, 0.45)'},
            ]}
            hoverStyle={{opacity: 0.5}}>
            <BlurView
              intensity={20}
              tint="dark"
              style={[a.absolute, a.inset_0]}
            />
            <ButtonText style={{color: 'white'}}>
              <Trans>Sign in</Trans>
            </ButtonText>
          </Button>
        </View>
      </Animated.View>
    </>
  )
}
