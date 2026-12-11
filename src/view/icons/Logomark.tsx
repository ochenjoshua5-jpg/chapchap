import {Image} from 'expo-image'
import {type ImageStyle, type StyleProp} from 'react-native'
import {type PathProps} from 'react-native-svg'

const ratio = 295 / 327

type Props = {
  fill?: PathProps['fill']
  width?: number | string
  style?: StyleProp<ImageStyle>
}

/**
 * ChapChap's colorful mark, derived from the canonical transparent logo asset.
 */
export function Logomark({fill: _fill, width = 32, style}: Props) {
  const size = Number.parseInt(`${width}`, 10)

  return (
    <Image
      source={require('../../../assets/chapchap/mark.png')}
      accessibilityLabel="ChapChap"
      accessibilityIgnoresInvertColors
      contentFit="contain"
      style={[{width: size, height: size * ratio}, style]}
    />
  )
}
