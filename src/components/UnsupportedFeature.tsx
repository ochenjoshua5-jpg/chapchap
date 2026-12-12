import {type ComponentType} from 'react'
import {View} from 'react-native'
import {useLingui} from '@lingui/react/macro'

import {CHAPCHAP_DEFERRED_FEATURES_OFF} from '#/env'
import {atoms as a, useTheme} from '#/alf'
import {type ChapchapSurface} from '#/lib/chapchap-surfaces'
import * as Layout from '#/components/Layout'
import {Text} from '#/components/Typography'

/**
 * Screens for features that have no ChapChap/Supabase backend yet.
 *
 * Their entry points are hidden (see #/lib/chapchap-surfaces), so reaching one
 * of these is only possible through a stale deep link, an old bookmark or a
 * hand-typed URL. Such a link should behave like any other link to something
 * that is not there: a plain "page not found", not a promise that a feature is
 * coming, and never a screen that fetches data the engine cannot serve.
 */
/**
 * One list, not two: a deferred screen is deferred for the same reason and
 * behind the same flag as the entry point that would open it, so the type is the
 * surface name. `customFeeds` and `posting` are kept as aliases of the surfaces
 * they covered before so existing call sites keep typechecking.
 */
export type DeferredFeature =
  | ChapchapSurface
  | 'customFeeds'
  | 'posting'

export function DeferredFeatureNotFound() {
  const t = useTheme()
  const {t: l} = useLingui()

  return (
    <Layout.Screen>
      <Layout.Header.Outer>
        <Layout.Header.BackButton />
        <Layout.Header.Content>
          <Layout.Header.TitleText>{l`Not found`}</Layout.Header.TitleText>
        </Layout.Header.Content>
        <Layout.Header.Slot />
      </Layout.Header.Outer>
      <Layout.Content>
        <View style={[a.px_xl, a.py_2xl, a.align_center]}>
          <Text
            style={[
              a.text_center,
              a.font_bold,
              a.text_2xl,
              a.mb_md,
              t.atoms.text,
            ]}>
            {l`We couldn't find that page`}
          </Text>
          <Text
            style={[a.text_center, a.text_md, t.atoms.text_contrast_medium]}>
            {l`The link may be out of date. Go back and try again.`}
          </Text>
        </View>
      </Layout.Content>
    </Layout.Screen>
  )
}

/**
 * Wrap a screen so that, while deferred features are off, navigating to it
 * renders the not-found state instead of the screen (and instead of its data
 * fetching, which has no backend to talk to).
 *
 * Use at module scope so the wrapped component keeps a stable identity:
 * `const GatedFooScreen = gateDeferredFeature(FooScreen, 'lists')`.
 */
export function gateDeferredFeature<P extends object>(
  Screen: ComponentType<P>,
  _feature: DeferredFeature,
) {
  function DeferredFeatureGate(props: P) {
    if (CHAPCHAP_DEFERRED_FEATURES_OFF) {
      return <DeferredFeatureNotFound />
    }
    return <Screen {...props} />
  }

  DeferredFeatureGate.displayName = `DeferredFeatureGate(${
    Screen.displayName ?? Screen.name ?? 'Screen'
  })`

  return DeferredFeatureGate
}

/** Guard for imperative actions (buttons, mutations) of a deferred feature. */
export function assertDeferredFeatureAvailable(feature: DeferredFeature) {
  if (CHAPCHAP_DEFERRED_FEATURES_OFF) {
    throw new Error(`${feature} is not part of this build`)
  }
}
