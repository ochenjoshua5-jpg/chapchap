import {View} from 'react-native'

import {atoms as a, useTheme} from '#/alf'
import {Text} from '#/components/Typography'

/**
 * Placeholder slot for the ChapChap logo.
 *
 * The auth header used to draw the Bluesky butterfly (`Logomark`), which is
 * another product's branding. Until the real ChapChap mark exists, this renders
 * a neutral brand tile in the product's own colour: a rounded square with the
 * "CC" monogram. Swapping in the real asset means replacing the innards of this
 * one component - callers only ever ask for `AuthLogo`.
 *
 * TODO(brand): drop the exported SVG/PNG into the space below and delete the
 * monogram. Keep the `authLogo` testID so the smoke test can see it.
 */
export function AuthLogo({
  size = 32,
  testID = 'authLogo',
}: {
  size?: number
  testID?: string
}) {
  const t = useTheme()

  return (
    <View
      testID={testID}
      accessibilityRole="image"
      accessibilityLabel="ChapChap"
      accessibilityHint="ChapChap logo mark"
      style={[
        a.align_center,
        a.justify_center,
        {
          width: size,
          height: size,
          borderRadius: size * 0.3,
          backgroundColor: t.palette.primary_500,
        },
      ]}>
      <Text
        style={{
          color: t.palette.white,
          fontSize: size * 0.46,
          lineHeight: size * 0.5,
          fontWeight: '800',
          letterSpacing: -0.5,
        }}>
        CC
      </Text>
    </View>
  )
}
