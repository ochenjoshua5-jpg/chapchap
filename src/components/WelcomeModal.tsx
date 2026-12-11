import {useEffect, useEffectEvent, useState} from 'react'
import {View} from 'react-native'
import {ImageBackground} from 'expo-image'
import {Trans, useLingui} from '@lingui/react/macro'
import * as FocusGuards from '@radix-ui/react-focus-guards'
import * as FocusScope from '@radix-ui/react-focus-scope'

import {useLoggedOutViewControls} from '#/state/shell/logged-out'
import {Logo} from '#/view/icons/Logo'
import {atoms as a, flatten, useBreakpoints, useTheme, web} from '#/alf'
import {Button, ButtonText} from '#/components/Button'
import {type WelcomeModalControl} from '#/components/hooks/useWelcomeModal.shared'
import {TimesLarge_Stroke2_Corner0_Rounded as XIcon} from '#/components/icons/Times'
import {Text} from '#/components/Typography'
import {useAnalytics} from '#/analytics'

const welcomeModalBg = require('../../assets/images/welcome-modal-bg.jpg')

interface WelcomeModalProps {
  control: WelcomeModalControl
}

export function WelcomeModal({control}: WelcomeModalProps) {
  const t = useTheme()
  const {t: l} = useLingui()
  const ax = useAnalytics()
  const {requestSwitchToAccount} = useLoggedOutViewControls()
  const {gtMobile} = useBreakpoints()
  const [isExiting, setIsExiting] = useState(false)

  const fadeOutAndClose = (callback?: () => void) => {
    setIsExiting(true)
    setTimeout(() => {
      control.close()
      if (callback) callback()
    }, 150)
  }

  const onPresented = useEffectEvent(() => {
    ax.metric('welcomeModal:presented', {})
  })

  useEffect(() => {
    if (control.isOpen) {
      onPresented()
    }
  }, [control.isOpen])

  const onPressCreateAccount = () => {
    ax.metric('welcomeModal:signupClicked', {})
    control.close()
    requestSwitchToAccount({requestedAccount: 'new'})
  }

  /*
   * Read-only entry: skips account creation entirely and asks only for the
   * school and its access code.
   */
  const onPressGuest = () => {
    control.close()
    requestSwitchToAccount({requestedAccount: 'guest'})
  }

  const onPressSignIn = () => {
    ax.metric('welcomeModal:signinClicked', {})
    control.close()
    requestSwitchToAccount({requestedAccount: 'existing'})
  }

  FocusGuards.useFocusGuards()

  /*
   * The card behind these two buttons is artwork, and it stays pale in dark
   * mode, so the text is a fixed dark blue rather than a palette colour that
   * flips with the theme: `primary_600` on the clouds measured 4.33:1 in light
   * mode and the dark palette's light blue only 1.12:1 — both under what a 15px
   * label needs. This literal is 8.6:1 on the artwork and cannot flip.
   */
  const linkText = {color: '#003A8C'}

  return (
    <View
      role="dialog"
      aria-modal
      style={[
        a.fixed,
        a.inset_0,
        a.justify_center,
        a.align_center,
        {zIndex: 9999, backgroundColor: 'rgba(0,0,0,0.2)'},
        web({backdropFilter: 'blur(15px)'}),
        isExiting ? a.fade_out : a.fade_in,
      ]}>
      <FocusScope.FocusScope asChild loop trapped>
        <View
          style={flatten([
            {
              maxWidth: 800,
              maxHeight: 600,
              width: '90%',
              height: '90%',
              backgroundColor: '#C0DCF0',
            },
            a.rounded_lg,
            a.overflow_hidden,
            a.zoom_in,
          ])}>
          <ImageBackground
            source={welcomeModalBg}
            style={[a.flex_1, a.justify_center]}
            contentFit="cover">
            <View style={[a.gap_2xl, a.align_center, a.p_4xl]}>
              <View
                style={[
                  a.flex_row,
                  a.align_center,
                  a.justify_center,
                  a.w_full,
                  a.p_0,
                ]}>
                <View style={[a.flex_row, a.align_center, a.gap_xs]}>
                  <Logo allowVariants={false} width={26} />
                  <Text
                    style={[
                      a.text_2xl,
                      a.font_semi_bold,
                      a.user_select_none,
                      {color: '#354358', letterSpacing: -0.5},
                    ]}>
                    ChapChap
                  </Text>
                </View>
              </View>
              <View
                style={[
                  a.gap_sm,
                  a.align_center,
                  a.pt_5xl,
                  a.pb_3xl,
                  a.mt_2xl,
                ]}>
                <Text
                  style={[
                    gtMobile ? a.text_4xl : a.text_3xl,
                    a.font_semi_bold,
                    a.text_center,
                    /*
                     * Solid, not the gradient fade this used to carry: on the
                     * pale artwork the faded tail ("control.") measured 1.7:1,
                     * under even the 3:1 large-text rule. #313F54 is 8.4:1.
                     */
                    {color: '#313F54'},
                    web({
                      lineHeight: 1.2,
                      letterSpacing: -0.5,
                    }),
                  ]}>
                  <Trans>Real people.</Trans>
                  {'\n'}
                  <Trans>Real conversations.</Trans>
                  {'\n'}
                  <Trans>Social media you control.</Trans>
                </Text>
              </View>
              {/*
                Three ways in, all buttons with visible text: create an
                account, sign in to one that exists, or explore a school's feed
                read-only with its access code. The guest entry replaced an
                "Explore" link that only dismissed the sheet.
              */}
              <View style={[a.gap_sm, a.align_center]}>
                <Button
                  testID="welcomeModalCreateAccountButton"
                  onPress={onPressCreateAccount}
                  label={l`Create account`}
                  size="large"
                  color="primary"
                  style={{
                    width: 220,
                    backgroundColor: t.palette.primary_500,
                  }}>
                  <ButtonText>
                    <Trans>Create account</Trans>
                  </ButtonText>
                </Button>
                <Button
                  testID="welcomeModalSignInButton"
                  onPress={onPressSignIn}
                  label={l`Sign in`}
                  size="large"
                  color="primary"
                  variant="ghost"
                  style={[a.bg_transparent, {width: 220}]}
                  hoverStyle={[a.bg_transparent]}>
                  {({hovered}) => (
                    <ButtonText style={[linkText, hovered && [a.underline]]}>
                      <Trans>Sign in</Trans>
                    </ButtonText>
                  )}
                </Button>
                <Button
                  testID="welcomeModalGuestButton"
                  onPress={onPressGuest}
                  label={l`Explore with school code`}
                  size="large"
                  color="primary"
                  variant="ghost"
                  style={[a.bg_transparent, {width: 220}]}
                  hoverStyle={[a.bg_transparent]}>
                  {({hovered}) => (
                    <ButtonText style={[linkText, hovered && [a.underline]]}>
                      <Trans>Explore with school code</Trans>
                    </ButtonText>
                  )}
                </Button>
                <Text
                  style={[
                    a.text_xs,
                    a.text_center,
                    a.pt_sm,
                    {color: '#405168'},
                  ]}>
                  <Trans>
                    Exploring shows your school's feed without an account.
                  </Trans>
                </Text>
              </View>
            </View>
            <Button
              label={l`Close welcome modal`}
              style={[
                a.absolute,
                {
                  top: 8,
                  right: 8,
                },
                a.bg_transparent,
              ]}
              hoverStyle={[a.bg_transparent]}
              onPress={() => {
                ax.metric('welcomeModal:dismissed', {})
                fadeOutAndClose()
              }}
              color="secondary"
              size="small"
              variant="ghost"
              shape="round">
              {({hovered, pressed, focused}) => (
                <XIcon
                  size="md"
                  style={{
                    color: '#354358',
                    opacity: hovered || pressed || focused ? 1 : 0.7,
                  }}
                />
              )}
            </Button>
          </ImageBackground>
        </View>
      </FocusScope.FocusScope>
    </View>
  )
}
