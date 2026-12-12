/**
 * The deep-link half of the deferred-surface gate.
 *
 * Hiding an entry point only removes the *button*. A stale link, an old
 * bookmark or a hand-typed URL still routes to the screen, and an ungated screen
 * then fetches endpoints this backend does not implement - which is exactly the
 * "empty screen plus error toast" the gate exists to prevent.
 * `gateDeferredFeature` is what turns those navigations into a plain not-found.
 *
 * The wrapper is tested by *which component it renders*, not by mounting the
 * real not-found tree: that tree is `Layout.Screen` plus a dozen providers, and
 * none of them are what this test is about.
 */
import {render} from '@testing-library/react-native'
import {Text} from 'react-native'

import {type DeferredFeature} from './UnsupportedFeature'

jest.mock('#/env', () => ({CHAPCHAP_DEFERRED_FEATURES_OFF: true}))

// `Layout` (used by the real not-found tree) pulls in reanimated, whose native
// half is absent in jest. Replacing it with a marker keeps the test honest: if
// the gate let the screen through we would see REAL SCREEN instead.
jest.mock('#/lib/chapchap-surfaces', () => ({
  isChapchapSurfaceEnabled: () => false,
}))
jest.mock('./Layout', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  const {Text} =
    jest.requireActual<typeof import('react-native')>('react-native')
  const stub = ({children}: {children?: React.ReactNode}) =>
    React.createElement(Text, null, children)
  return {
    Screen: stub,
    Content: stub,
    Header: {
      Outer: stub,
      BackButton: () => null,
      Content: stub,
      TitleText: stub,
      Slot: () => null,
    },
  }
})
jest.mock('@lingui/react/macro', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  const {Text} =
    jest.requireActual<typeof import('react-native')>('react-native')
  const passthrough = (props: {children?: React.ReactNode}) =>
    React.createElement(Text, null, props.children)
  return {
    Trans: passthrough,
    useLingui: () => ({t: (strings: TemplateStringsArray) => strings[0]}),
  }
})
jest.mock('@lingui/react', () => ({
  useLingui: () => ({_: (strings: TemplateStringsArray) => strings[0]}),
}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  useTheme: () => ({atoms: {text: {}, text_contrast_medium: {}}}),
  useAlf: () => ({fonts: {}, flags: {}}),
}))
// Typography normalises styles through alf internals; the not-found text itself
// is not what this test is about.
jest.mock('#/components/Typography', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  const {Text} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {
    Text: (props: {children?: React.ReactNode}) =>
      React.createElement(Text, null, props.children),
  }
})

import {gateDeferredFeature} from './UnsupportedFeature'

function Probe() {
  return <Text>REAL SCREEN</Text>
}

describe('gateDeferredFeature', () => {
  for (const surface of [
    'bookmarks',
    'feeds',
    'customFeeds',
    'lists',
    'starterPacks',
    'messages',
  ] as const satisfies readonly DeferredFeature[]) {
    it(`renders not-found instead of the ${surface} screen`, () => {
      const Gated = gateDeferredFeature(Probe, surface)
      const {queryByText, toJSON} = render(<Gated />)
      // The screen body never runs, so nothing it would fetch is fetched.
      expect(queryByText('REAL SCREEN')).toBeNull()
      // Something other than the screen rendered: the not-found state, whose
      // exact text is translated and so is not asserted here.
      expect(toJSON()).not.toBeNull()
    })
  }

  it('keeps a stable display name for the wrapped screen', () => {
    const Gated = gateDeferredFeature(Probe, 'bookmarks')
    expect(Gated.displayName).toBe('DeferredFeatureGate(Probe)')
  })
})
