import {ScrollView, View} from 'react-native'
import {useSafeAreaInsets} from 'react-native-safe-area-context'

import {atoms as a, useTheme, web} from '#/alf'
import {BUILD_STAMP, IS_PRODUCTION_BUILD} from '#/lib/buildInfo'
import {useWebMediaQueries} from '#/lib/hooks/useWebMediaQueries'
import {Text} from '#/components/Typography'
import {IS_WEB} from '#/env'
import {authTokens} from './tokens'

/**
 * The one container every auth screen sits in.
 *
 * It does four things, once, so no screen has to remember them:
 *
 * 1. Keeps content 24px off both edges on phones (`screenPaddingX`) - nothing
 *    ever touches the screen edge, which is what made the old screens feel
 *    broken.
 * 2. Caps the column at 480px and centres it, so tablets and the web build do
 *    not stretch a login form across the whole window.
 * 3. Scrolls with the keyboard up (`keyboardShouldPersistTaps`), so the submit
 *    button is reachable instead of hidden behind the keyboard.
 * 4. Renders the title and subtitle in one place, with one gap to the fields,
 *    instead of each screen inventing its own heading spacing.
 *
 * `centerContent` is for short forms (sign in): the card sits in the optical
 * middle of the screen rather than clinging to the top. Long forms (create
 * account) start at the top and scroll.
 */
export function AuthScreen({
  testID,
  title,
  subtitle,
  children,
  centerContent = false,
  footer,
}: {
  testID?: string
  title?: React.ReactNode
  subtitle?: React.ReactNode
  children: React.ReactNode
  centerContent?: boolean
  footer?: React.ReactNode
}) {
  const t = useTheme()
  const insets = useSafeAreaInsets()
  const {isMobile} = useWebMediaQueries()
  const hasHeading = Boolean(title || subtitle)

  return (
    <ScrollView
      testID={testID}
      style={[a.flex_1, a.w_full]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      /*
       * The logged-out shell already applies the top/bottom safe-area insets, so
       * we only add the content padding here (plus horizontal insets for
       * landscape/notch). Horizontal padding is always 24px on phones so content
       * never touches the edges.
       */
      contentContainerStyle={[
        a.flex_grow,
        {
          paddingTop: authTokens.screenPaddingTop,
          paddingBottom: authTokens.screenPaddingBottom,
          paddingLeft: authTokens.screenPaddingX + insets.left,
          paddingRight: authTokens.screenPaddingX + insets.right,
        },
      ]}>
      <View
        style={[
          a.w_full,
          a.self_center,
          a.flex_grow,
          {maxWidth: authTokens.maxContentWidth},
          centerContent && a.justify_center,
          /* On web desktop the side panel already frames the form; give the
           * content a small top nudge so it doesn't sit flush. */
          web(!isMobile && {paddingTop: 8}),
        ]}>
        {hasHeading ? (
          <View
            style={{
              gap: authTokens.labelGap,
              marginBottom: authTokens.titleToFields,
            }}>
            {title ? (
              <Text
                accessibilityRole="header"
                style={[authTokens.title, t.atoms.text]}>
                {title}
              </Text>
            ) : null}
            {subtitle ? (
              <Text style={[authTokens.subtitle, t.atoms.text_contrast_medium]}>
                {subtitle}
              </Text>
            ) : null}
          </View>
        ) : null}
        <View style={{gap: authTokens.fieldGap}}>{children}</View>
        {footer ? (
          <View style={{marginTop: authTokens.sectionGap}}>{footer}</View>
        ) : null}
        {/*
          Which bundle this is, printed small under every auth screen - but only
          on builds someone installs by hand (preview APK, dev client, e2e).
          If a phone shows old copy, this line says whether the phone is running
          the commit that was just built.
        */}
        {!IS_PRODUCTION_BUILD ? (
          <Text
            testID="buildStamp"
            style={[
              authTokens.hint,
              a.text_center,
              {marginTop: authTokens.sectionGap},
              t.atoms.text_contrast_low,
            ]}>
            {BUILD_STAMP}
          </Text>
        ) : null}
      </View>
    </ScrollView>
  )
}
