import {forwardRef, type ComponentRef} from 'react'
import {type TextProps, View} from 'react-native'
import {type PathProps, type SvgProps} from 'react-native-svg'
import {Image} from 'expo-image'

import {flatten} from '#/alf'

type Props = {
  allowVariants?: boolean
  fill?: PathProps['fill']
  style?: TextProps['style']
} & Omit<SvgProps, 'style'>

export const Logo = forwardRef<ComponentRef<typeof View>, Props>(
  function LogoImpl(props, ref) {
    const {allowVariants: _allowVariants, fill: _fill, style, ...rest} = props
    const styles = flatten(style)
    // @ts-expect-error width may be passed as string or number
    const size = parseInt(rest.width || 32, 10)

    return (
      <View
        ref={ref}
        style={[
          {
            width: size,
            height: size,
            borderRadius: size * 0.22,
            overflow: 'hidden',
          },
          styles,
        ]}>
        <Image
          source={require('../../../assets/chapchap/splash-icon.png')}
          accessibilityLabel="ChapChap"
          accessibilityHint=""
          accessibilityIgnoresInvertColors
          contentFit="contain"
          style={{width: size, height: size}}
        />
      </View>
    )
  },
)
