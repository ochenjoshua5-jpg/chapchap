import {Pressable, View} from 'react-native'
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated'
import {useLingui} from '@lingui/react/macro'

import {atoms as a} from '#/alf'

export function WelcomeAuthSheetContent({
  height,
  children,
  onDismiss,
}: React.PropsWithChildren<{height: number; onDismiss: () => void}>) {
  const {t: l} = useLingui()
  const dragY = useSharedValue(0)
  const startY = useSharedValue(0)
  const hasDragged = useSharedValue(false)
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{translateY: dragY.value}],
  }))

  return (
    <Animated.View
      style={[a.flex_1, a.w_full, a.overflow_hidden, {height}, animatedStyle]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={l`Close sign in`}
        onPress={() => {
          if (!hasDragged.value) onDismiss()
        }}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={event => {
          startY.value = event.nativeEvent.pageY
          hasDragged.value = false
        }}
        onResponderMove={event => {
          const distance = event.nativeEvent.pageY - startY.value
          if (Math.abs(distance) > 8) hasDragged.value = true
          dragY.value = Math.max(0, distance)
        }}
        onResponderRelease={event => {
          const distance = Math.max(0, event.nativeEvent.pageY - startY.value)
          if (distance > 120) {
            onDismiss()
          } else {
            dragY.value = withSpring(0, {
              damping: 24,
              stiffness: 220,
              reduceMotion: ReduceMotion.System,
            })
          }
        }}
        onResponderTerminate={() => {
          dragY.value = withSpring(0, {
            damping: 24,
            stiffness: 220,
            reduceMotion: ReduceMotion.System,
          })
        }}
        style={{height: 48, alignItems: 'center', justifyContent: 'center'}}>
        <View
          pointerEvents="none"
          style={{
            width: 38,
            height: 5,
            borderRadius: 5,
            backgroundColor: 'rgba(255,255,255,0.76)',
          }}
        />
      </Pressable>
      {children}
    </Animated.View>
  )
}
