import {Image} from 'expo-image'
import {View} from 'react-native'

import {atoms as a} from '#/alf'

/**
 * The ChapChap mark used by the auth entry points and auth headers.
 */
export function AuthLogo({
  size = 32,
  testID = 'authLogo',
}: {
  size?: number
  testID?: string
}) {
  return (
    <View
      testID={testID}
      accessibilityRole="image"
      accessibilityLabel="ChapChap"
      style={[a.align_center, a.justify_center, {width: size, height: size}]}>
      <Image
        source={require('../../../assets/chapchap/mark.png')}
        accessibilityIgnoresInvertColors
        contentFit="contain"
        style={{width: size, height: size}}
      />
    </View>
  )
}
