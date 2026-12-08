import {type ComponentType} from 'react'
import {View} from 'react-native'
import {Trans} from '@lingui/react/macro'

import {CHAPCHAP_DEFERRED_FEATURES_OFF} from '#/env'
import {atoms as a, useTheme} from '#/alf'
import * as Layout from '#/components/Layout'
import {Text} from '#/components/Typography'

/**
 * Features that exist in the UI but have no ChapChap/Supabase backend yet.
 * When `CHAPCHAP_DEFERRED_FEATURES_OFF` is on (the default for deployed
 * builds) they are replaced with an explanation instead of being allowed to
 * fail while fetching.
 */
export type DeferredFeature =
  'messages' | 'lists' | 'customFeeds' | 'starterPacks' | 'posting'

const TITLES: Record<DeferredFeature, string> = {
  messages: 'Messages are not available yet',
  lists: 'Lists are not available yet',
  customFeeds: 'Custom feeds are not available yet',
  starterPacks: 'Starter packs are not available yet',
  posting: 'Posting is not available yet',
}

const BODY: Record<DeferredFeature, string> = {
  messages: 'Chat needs a backend that this build does not ship with yet.',
  lists:
    'Lists need a backend that this build does not ship with yet. Your other ChapChap features keep working.',
  customFeeds:
    'Custom feeds need a backend that this build does not ship with yet.',
  starterPacks:
    'Starter packs need a backend that this build does not ship with yet.',
  posting:
    'Writing posts needs the write path that this build does not ship with yet.',
}

export function isDeferredFeatureOff() {
  return CHAPCHAP_DEFERRED_FEATURES_OFF
}

/** Full-screen state for a deferred feature reached by URL or deep link. */
export function UnsupportedFeatureScreen({
  feature,
}: {
  feature: DeferredFeature
}) {
  const t = useTheme()

  return (
    <Layout.Center>
      <View style={[a.px_xl, a.py_2xl, a.align_center]}>
        <Text
          style={[
            a.text_center,
            a.font_bold,
            a.text_2xl,
            a.mb_md,
            t.atoms.text,
          ]}>
          {TITLES[feature]}
        </Text>
        <Text style={[a.text_center, a.text_md, t.atoms.text_contrast_medium]}>
          {BODY[feature]}
        </Text>
      </View>
    </Layout.Center>
  )
}

/** Inline notice for a deferred feature inside an otherwise working screen. */
export function UnsupportedFeatureNotice({
  feature,
}: {
  feature: DeferredFeature
}) {
  const t = useTheme()

  return (
    <View
      style={[
        a.w_full,
        a.px_xl,
        a.py_lg,
        a.border_t,
        t.atoms.border_contrast_low,
      ]}>
      <Text style={[a.text_md, a.font_bold, a.mb_xs, t.atoms.text]}>
        {TITLES[feature]}
      </Text>
      <Text style={[a.text_sm, t.atoms.text_contrast_medium]}>
        {BODY[feature]}
      </Text>
    </View>
  )
}

/**
 * Wrap a screen so that, while deferred features are off, navigating to it
 * renders the "not available yet" state instead of the screen (and instead of
 * its data fetching, which has no backend to talk to).
 *
 * Use at module scope so the wrapped component keeps a stable identity:
 * `const GatedFooScreen = gateDeferredFeature(FooScreen, 'lists')`.
 */
export function gateDeferredFeature<P extends object>(
  Screen: ComponentType<P>,
  feature: DeferredFeature,
) {
  function DeferredFeatureGate(props: P) {
    if (CHAPCHAP_DEFERRED_FEATURES_OFF) {
      return <UnsupportedFeatureScreen feature={feature} />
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
    throw new Error(BODY[feature])
  }
}

// Re-exported so screens can inline the copy without importing `#/env`.
export {TITLES as deferredFeatureTitles}
