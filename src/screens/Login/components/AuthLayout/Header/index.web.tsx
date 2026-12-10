import {useContext} from 'react'
import {type GestureResponderEvent, View} from 'react-native'
import {useLingui} from '@lingui/react/macro'

import {HITSLOP_30} from '#/lib/constants'
import {atoms as a} from '#/alf'
import {AuthLogo} from '#/components/auth/AuthLogo'
import {Button, ButtonIcon, type ButtonProps} from '#/components/Button'
import {ArrowLeft_Stroke2_Corner0_Rounded as ArrowLeft} from '#/components/icons/Arrow'
import {Header} from '#/components/Layout'
import {AuthLayoutNavigationContext} from '../context'

/**
 * The auth header on the web.
 *
 * It used to render nothing at all on web (`return null` for every part), which
 * left the browser build with no back control and no logo - the form's own
 * "Back" button was the only way out, and it was removed when the duplicate
 * back control went away. This is the same header as native, minus the
 * insets the browser does not have: one 44x44 back target, one centred mark,
 * aligned with the form column.
 */
export const Slot = Header.Slot

export function Outer({children}: {children: React.ReactNode}) {
  return (
    <View
      style={[
        a.w_full,
        a.flex_row,
        a.align_center,
        a.gap_sm,
        a.self_center,
        {maxWidth: 600, minHeight: 52, paddingHorizontal: 24},
      ]}>
      {children}
    </View>
  )
}

export function Content({children}: {children?: React.ReactNode}) {
  return (
    <View style={[a.flex_1, a.justify_center, a.align_center, {minHeight: 44}]}>
      {children ?? <Logo />}
    </View>
  )
}

export function Logo() {
  return <AuthLogo size={30} />
}

export function BackButton({onPress, style, ...props}: Partial<ButtonProps>) {
  const {t: l} = useLingui()
  const navigation = useContext(AuthLayoutNavigationContext)

  const onPressBack = (evt: GestureResponderEvent) => {
    onPress?.(evt)
    if (evt.defaultPrevented) return
    navigation?.goBack()
  }

  if (!navigation) return null

  return (
    <Slot>
      <Button
        label={l`Go back`}
        onPress={onPressBack}
        size="small"
        variant="ghost"
        color="secondary"
        shape="round"
        hitSlop={HITSLOP_30}
        style={[a.bg_transparent, {width: 44, height: 44}, style]}
        {...props}>
        <ButtonIcon icon={ArrowLeft} size="lg" />
      </Button>
    </Slot>
  )
}
