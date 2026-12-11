import {Image} from 'expo-image'
import {type StyleProp, View, type ViewStyle} from 'react-native'
import {type PathProps} from 'react-native-svg'

import {atoms as a, useTheme} from '#/alf'
import {Text} from '#/components/Typography'

const markRatio = 295 / 327
const typeRatio = 31 / 136

type Props = {
  fill?: PathProps['fill']
  width?: number | string
  style?: StyleProp<ViewStyle>
}

/**
 * ChapChap's colorful mark paired with its wordmark.
 */
export function LogomarkWithType({fill, width = 136, style}: Props) {
  const t = useTheme()
  const size = Number.parseInt(`${width}`, 10)
  const height = size * typeRatio
  const textColor = typeof fill === 'string' ? fill : t.atoms.text.color

  return (
    <View
      style={[
        a.flex_row,
        a.align_center,
        {width: size, height, gap: height * 0.18},
        style,
      ]}>
      <Image
        source={require('../../../assets/chapchap/mark.png')}
        accessibilityLabel="ChapChap"
        accessibilityIgnoresInvertColors
        contentFit="contain"
        style={{width: height, height: height * markRatio}}
      />
      <Text
        style={[
          a.font_bold,
          {
            color: textColor,
            fontSize: height * 0.58,
            lineHeight: height,
            letterSpacing: -0.5,
          },
        ]}>
        ChapChap
      </Text>
    </View>
  )
}
