import {useState} from 'react'
import {View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {atoms as a, tokens, useTheme} from '#/alf'
import {Button} from '#/components/Button'
import * as TextField from '#/components/forms/TextField'
import {Eye_Stroke2_Corner0_Rounded as EyeIcon} from '#/components/icons/Eye'
import {EyeSlash_Stroke2_Corner0_Rounded as EyeSlashIcon} from '#/components/icons/EyeSlash'
import {Key_Stroke2_Corner2_Rounded as KeyIcon} from '#/components/icons/Key'
import {Text} from '#/components/Typography'

/**
 * The one school access code field.
 *
 * Codes are short PINs (`123abc`), so the field is not masked by default: the
 * visitor can read what they typed, and the toggle hides it when someone is
 * looking over their shoulder. The value is passed through untouched; the only
 * normalisation happens on the way out, in `normalizeAccessCode`.
 *
 * Both the signup and the guest panel render this component, so the label,
 * helper text, keyboard behaviour and toggle cannot drift apart.
 */
export function AccessCodeField({
  value,
  onChangeText,
  testID,
  disabled,
  onSubmitEditing,
}: {
  value: string
  onChangeText: (value: string) => void
  testID?: string
  disabled?: boolean
  onSubmitEditing?: () => void
}) {
  const t = useTheme()
  const {t: l} = useLingui()
  // Visible until the visitor chooses otherwise.
  const [masked, setMasked] = useState(false)

  return (
    <View>
      <TextField.LabelText>
        <Trans>Access code</Trans>
      </TextField.LabelText>
      <TextField.Root>
        <TextField.Icon icon={KeyIcon} />
        <TextField.Input
          testID={testID}
          value={value}
          onChangeText={onChangeText}
          label={l`school access code`}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry={masked}
          editable={!disabled}
          returnKeyType="done"
          onSubmitEditing={onSubmitEditing}
          blurOnSubmit={false}
        />
        <View style={[a.z_10, a.pl_sm, {marginRight: tokens.space.xs * -1}]}>
          <Button
            testID={testID ? `${testID}RevealButton` : undefined}
            onPress={() => setMasked(v => !v)}
            label={masked ? l`Show access code` : l`Hide access code`}
            color="secondary"
            size="small"
            shape="round"
            style={[a.bg_transparent]}
            hitSlop={tokens.space.sm}>
            {masked ? (
              <EyeIcon size="md" style={[t.atoms.text_contrast_medium]} />
            ) : (
              <EyeSlashIcon size="md" style={[t.atoms.text_contrast_medium]} />
            )}
          </Button>
        </View>
      </TextField.Root>
      <Text style={[t.atoms.text_contrast_medium, a.text_xs, a.mt_xs]}>
        <Trans>Ask your school for your code</Trans>
      </Text>
    </View>
  )
}
