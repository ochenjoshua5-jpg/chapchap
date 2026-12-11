import {type PathProps, type SvgProps} from 'react-native-svg'

import {usePalette} from '#/lib/hooks/usePalette'
import {atoms as a} from '#/alf'
import {Text} from '#/components/Typography'

export function Logotype({
  fill,
  ...rest
}: {fill?: PathProps['fill']} & SvgProps) {
  const pal = usePalette('default')
  // @ts-expect-error width may be passed as string or number
  const width = parseInt(rest.width || 110, 10)
  const fontSize = Math.max(18, Math.round(width * 0.22))

  return (
    <Text
      accessibilityLabel="ChapChap"
      accessibilityHint="ChapChap wordmark"
      style={[
        a.font_bold,
        {
          fontSize,
          lineHeight: fontSize * 1.15,
          letterSpacing: -0.5,
          color: typeof fill === 'string' ? fill : pal.text.color,
        },
      ]}>
      ChapChap
    </Text>
  )
}
