import {Pressable, View} from 'react-native'

import {atoms as a, useTheme} from '#/alf'
import {ChevronBottom_Stroke2_Corner0_Rounded as Chevron} from '#/components/icons/Chevron'
import {PinLocation_Stroke2_Corner0_Rounded as SchoolIcon} from '#/components/icons/PinLocation'
import {Text} from '#/components/Typography'
import {authTokens} from './tokens'

/**
 * The school picker, dressed as a select.
 *
 * It used to be an unlabelled button glued under the password field, so a
 * student could not tell what it was for or where one section ended and the
 * next began. Now it has the same label, height and radius as every other
 * control, a chevron that says "this opens a list", and a placeholder that
 * says what to do.
 */
export function AuthSelectField({
  testID,
  label,
  value,
  placeholder,
  onPress,
  disabled,
  hint,
  error,
}: {
  testID?: string
  label: string
  value?: string | null
  placeholder: string
  onPress: () => void
  disabled?: boolean
  hint?: string
  error?: string
}) {
  const t = useTheme()
  const hasValue = Boolean(value)

  return (
    <View>
      <Text
        testID={testID ? `${testID}Label` : undefined}
        style={[authTokens.label, t.atoms.text_contrast_medium, a.mb_sm]}>
        {label}
      </Text>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={hasValue ? `${label}: ${value}` : placeholder}
        accessibilityHint={hint}
        accessibilityState={{disabled: Boolean(disabled), expanded: false}}
        disabled={disabled}
        onPress={onPress}
        style={({pressed}) => [
          a.flex_row,
          a.align_center,
          a.w_full,
          {
            height: authTokens.controlHeight,
            borderRadius: authTokens.controlRadius,
            borderWidth: 1,
            borderColor: error
              ? t.palette.negative_300
              : pressed
                ? t.palette.contrast_100
                : t.palette.contrast_50,
            backgroundColor: t.palette.contrast_25,
            paddingLeft: authTokens.controlPaddingX,
            paddingRight: 12,
            gap: 8,
          },
          disabled && {opacity: 0.5},
        ]}>
        <SchoolIcon size="md" style={[{color: t.palette.contrast_500}]} />
        <Text
          numberOfLines={1}
          style={[
            {flex: 1, fontSize: 15},
            hasValue ? t.atoms.text : t.atoms.text_contrast_medium,
          ]}>
          {hasValue ? value : placeholder}
        </Text>
        <Chevron size="sm" style={[{color: t.palette.contrast_500}]} />
      </Pressable>
      {error ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[authTokens.hint, {color: t.palette.negative_500}, a.mt_sm]}>
          {error}
        </Text>
      ) : hint ? (
        <Text style={[authTokens.hint, t.atoms.text_contrast_medium, a.mt_sm]}>
          {hint}
        </Text>
      ) : null}
    </View>
  )
}
