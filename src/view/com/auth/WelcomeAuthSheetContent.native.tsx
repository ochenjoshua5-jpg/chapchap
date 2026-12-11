import {useMemo} from 'react'
import {Pressable, View} from 'react-native'
import {Gesture, GestureDetector} from 'react-native-gesture-handler'
import Animated, {
  ReduceMotion,
  runOnJS,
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
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{translateY: dragY.value}],
  }))
  const dragGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY(8)
        .failOffsetX([-24, 24])
        .onUpdate(event => {
          dragY.value = Math.max(0, event.translationY)
        })
        .onEnd(event => {
          if (event.translationY > 120 || event.velocityY > 900) {
            runOnJS(onDismiss)()
          } else {
            dragY.value = withSpring(0, {
              damping: 24,
              stiffness: 220,
              reduceMotion: ReduceMotion.System,
            })
          }
        }),
    [dragY, onDismiss],
  )

  return (
    <Animated.View
      style={[a.flex_1, a.w_full, a.overflow_hidden, {height}, animatedStyle]}>
      <GestureDetector gesture={dragGesture}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={l`Close sign in`}
          onPress={onDismiss}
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
      </GestureDetector>
      {children}
    </Animated.View>
  )
}
