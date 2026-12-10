import {useState} from 'react'
import {View} from 'react-native'
import {useLingui} from '@lingui/react/macro'

import {HITSLOP_20} from '#/lib/constants'
import {atoms as a, useTheme} from '#/alf'
import {Button} from '#/components/Button'
import * as TextField from '#/components/forms/TextField'
import {Eye_Stroke2_Corner0_Rounded as EyeIcon} from '#/components/icons/Eye'
import {EyeSlash_Stroke2_Corner0_Rounded as EyeSlashIcon} from '#/components/icons/EyeSlash'
import {Lock_Stroke2_Corner0_Rounded as LockIcon} from '#/components/icons/Lock'
import {type Props as SVGIconProps} from '#/components/icons/common'
import {Text} from '#/components/Typography'
import {authTokens} from './tokens'

export type AuthFieldProps = Omit<TextField.InputProps, 'children'> & {
  /** Sits above the input, 8px away. */
  label: string
  /** Sits below the input, 8px away, muted - replaced by `error` when set. */
  hint?: string
  /** Inline validation message. Readable red, never colour alone: it is text. */
  error?: string
  /** Every field on the auth screens shows one, or none of them do. */
  icon?: React.ComponentType<SVGIconProps>
  /** Rendered inside the field, right aligned (e.g. the reveal toggle). */
  trailing?: React.ReactNode
  /**
   * Adds the show/hide toggle. Used by password fields, and by the access code
   * because a student typing a short code deserves to check it too.
   */
  revealable?: boolean
}

/**
 * Label + input + hint/error, spaced the same way everywhere.
 *
 * The three gaps are the point: 8px from label to input, 8px from input to
 * hint, and the field's own height and radius come from `authTokens`. Callers
 * pass only content, never spacing.
 */
export function AuthField({
  label,
  hint,
  error,
  icon,
  trailing,
  revealable = false,
  style,
  secureTextEntry,
  ...inputProps
}: AuthFieldProps) {
  const t = useTheme()
  const {t: l} = useLingui()
  const [revealed, setRevealed] = useState(false)
  const masked = Boolean(secureTextEntry) && !revealed

  return (
    <View testID={inputProps.testID ? `${inputProps.testID}Field` : undefined}>
      <Text
        testID={inputProps.testID ? `${inputProps.testID}Label` : undefined}
        style={[authTokens.label, t.atoms.text_contrast_medium, a.mb_sm]}>
        {label}
      </Text>
      <TextField.Root
        isInvalid={Boolean(error)}
        chromeRadius={authTokens.controlRadius}
        style={{
          minHeight: authTokens.controlHeight,
          paddingLeft: authTokens.controlPaddingX,
          paddingRight: 8,
        }}>
        {icon ? <TextField.Icon icon={icon} /> : null}
        <TextField.Input
          {...inputProps}
          label={label}
          isInvalid={Boolean(error)}
          secureTextEntry={masked}
          style={[{paddingTop: 17, paddingBottom: 17}, style]}
        />
        {revealable ? (
          <RevealButton
            revealed={revealed}
            onPress={() => setRevealed(v => !v)}
            testID={
              inputProps.testID ? `${inputProps.testID}RevealButton` : undefined
            }
          />
        ) : null}
        {trailing}
      </TextField.Root>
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

/** The eye, shared by every revealable field so the affordance never varies. */
function RevealButton({
  revealed,
  onPress,
  testID,
}: {
  revealed: boolean
  onPress: () => void
  testID?: string
}) {
  const t = useTheme()
  const {t: l} = useLingui()

  return (
    <Button
      testID={testID}
      onPress={onPress}
      label={revealed ? l`Hide` : l`Show`}
      color="secondary"
      size="small"
      shape="round"
      hitSlop={{...HITSLOP_20, right: 8}}
      style={[
        a.z_20,
        a.bg_transparent,
        {width: authTokens.minTouchTarget, height: authTokens.minTouchTarget},
      ]}>
      {revealed ? (
        <EyeSlashIcon size="md" style={[t.atoms.text_contrast_medium]} />
      ) : (
        <EyeIcon size="md" style={[t.atoms.text_contrast_medium]} />
      )}
    </Button>
  )
}

/**
 * A password field: same field shell, with the reveal toggle every
 * password-type input on the auth screens gets.
 */
export function AuthPasswordField({
  label,
  hint,
  error,
  ...inputProps
}: Omit<AuthFieldProps, 'trailing' | 'revealable'> & {label: string}) {
  return (
    <AuthField
      {...inputProps}
      label={label}
      hint={hint}
      error={error}
      icon={LockIcon}
      secureTextEntry
      revealable
    />
  )
}
