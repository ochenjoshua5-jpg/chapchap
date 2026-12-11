import {type GestureResponderEvent, View} from 'react-native'

import {atoms as a, useTheme} from '#/alf'
import {Button, ButtonText} from '#/components/Button'
import {Loader} from '#/components/Loader'
import {Text} from '#/components/Typography'
import {authTokens} from './tokens'

const controlGeometry = {
  height: authTokens.controlHeight,
  borderRadius: authTokens.controlRadius,
}

/**
 * The one filled button on a screen: full width, 52px tall, 12px radius, the
 * brand fill. Everything else is quieter than this.
 */
export function PrimaryButton({
  testID,
  label,
  children,
  onPress,
  disabled,
  loading = false,
}: {
  testID?: string
  label: string
  children: React.ReactNode
  onPress?: () => void
  disabled?: boolean
  loading?: boolean
}) {
  return (
    <Button
      testID={testID}
      label={label}
      color="primary"
      size="large"
      shape="rectangular"
      disabled={disabled || loading}
      onPress={onPress}
      style={[
        a.w_full,
        a.flex_row,
        a.align_center,
        a.justify_center,
        {gap: 8},
        controlGeometry,
      ]}>
      {loading ? <Loader size="sm" /> : null}
      <ButtonText>{children}</ButtonText>
    </Button>
  )
}

/**
 * The second-ranked action: same size and shape, but tinted and outlined so it
 * reads as "also available" rather than "do this".
 */
export function SecondaryButton({
  testID,
  label,
  children,
  onPress,
  disabled,
}: {
  testID?: string
  label: string
  children: React.ReactNode
  onPress?: () => void
  disabled?: boolean
}) {
  const t = useTheme()

  return (
    <Button
      testID={testID}
      label={label}
      color="secondary"
      size="large"
      shape="rectangular"
      disabled={disabled}
      onPress={onPress}
      style={[
        a.w_full,
        a.flex_row,
        a.align_center,
        a.justify_center,
        {gap: 8},
        controlGeometry,
        {
          borderWidth: 1,
          borderColor: t.palette.contrast_100,
          backgroundColor: 'transparent',
        },
      ]}>
      <ButtonText>{children}</ButtonText>
    </Button>
  )
}

/**
 * A tertiary action, text only. Used for "Forgot password?" and the
 * "New to ChapChap? Create account" style switches, which must not compete
 * with the two buttons above them.
 */
export function TextLink({
  testID,
  label,
  accessibilityHint,
  onPress,
  children,
}: {
  testID?: string
  label?: string
  accessibilityHint: string
  onPress: (e: GestureResponderEvent) => void
  children: React.ReactNode
}) {
  const t = useTheme()

  return (
    <Text
      testID={testID}
      accessibilityRole="link"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      style={[
        authTokens.label,
        {paddingVertical: 8},
        {
          color:
            t.scheme === 'light'
              ? t.palette.primary_600
              : t.palette.primary_700,
        },
      ]}>
      {children}
    </Text>
  )
}

/** Two hairlines with a word between them: "or". */
export function OrDivider({label}: {label: string}) {
  const t = useTheme()

  return (
    <View
      testID="authOrDivider"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[a.flex_row, a.align_center, {gap: 12}]}>
      <View
        style={[a.flex_1, {height: 1, backgroundColor: t.palette.contrast_100}]}
      />
      <Text style={[authTokens.hint, t.atoms.text_contrast_medium]}>
        {label}
      </Text>
      <View
        style={[a.flex_1, {height: 1, backgroundColor: t.palette.contrast_100}]}
      />
    </View>
  )
}
