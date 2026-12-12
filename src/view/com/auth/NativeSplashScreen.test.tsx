import {render} from '@testing-library/react-native'
import {i18n} from '@lingui/core'
import {I18nProvider} from '@lingui/react'

// The screen pulls the full design system (reanimated atoms, dialogs, layout)
// and a haptics hook backed by preferences. Neither is needed to assert on the
// copy, so keep the tree to plain React Native primitives.
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  useBreakpoints: () => ({gtPhone: false}),
  useTheme: () => ({atoms: {}, palette: {}}),
  web: () => undefined,
  native: () => undefined,
}))
jest.mock('expo-image', () => {
  const {View} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {Image: View}
})
jest.mock('expo-asset', () => ({
  Asset: {fromModule: () => ({downloadAsync: () => {}})},
}))
jest.mock('expo-blur', () => {
  const {View} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {BlurView: View}
})
jest.mock('expo-linear-gradient', () => {
  const {View} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {LinearGradient: View}
})
jest.mock('#/lib/haptics', () => ({useHaptics: () => ({tap: () => {}})}))
jest.mock('#/components/Link', () => {
  const {View} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {InlineLinkText: View}
})
jest.mock('#/components/Button', () => {
  const {Text, View} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {Button: View, ButtonText: Text}
})
jest.mock('#/components/Typography', () => {
  const {Text} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {Text}
})
jest.mock('#/components/auth/AuthLogo', () => {
  const {View} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {AuthLogo: View}
})

const {NativeSplashScreen} = require('#/view/com/auth/NativeSplashScreen')
const {messages} = require('#/locale/locales/en/messages')

/**
 * Matches a Lingui id, e.g. `GnO0OF`, leaking into the UI as visible text.
 */
const RAW_MESSAGE_ID = /^[A-Za-z0-9+/]{6}$/

// The welcome copy that regressed in a shipped Android build.
const WELCOME_COPY = [
  'Connect • Share • Belong',
  'Your school community in one app',
  'Your school, all in one place.',
  'By continuing, you agree to our Terms and Privacy Policy.',
]

/**
 * Production builds strip the `message` prop from Lingui macros and resolve
 * text from the compiled catalog by id alone. Jest runs the test environment,
 * where the unstripped source message survives as a fallback, so drop that
 * argument to reproduce what a device sees.
 */
function resolveWithoutSourceText() {
  const translate = i18n._.bind(i18n)
  i18n._ = ((id: string, values?: Record<string, unknown>) =>
    translate(id, values)) as typeof i18n._
  return () => {
    i18n._ = translate as typeof i18n._
  }
}

/**
 * Guards the welcome screen against rendering raw Lingui ids: the compiled
 * catalog has to carry every string the screen asks for, because production
 * builds have no source-text fallback.
 */
test('renders welcome copy instead of raw message ids', () => {
  i18n.loadAndActivate({locale: 'en', messages})
  const restore = resolveWithoutSourceText()

  try {
    const screen = render(
      <I18nProvider i18n={i18n}>
        <NativeSplashScreen
          onPressSignin={() => {}}
          onPressCreateAccount={() => {}}
          onPressExploreGuest={() => {}}
        />
      </I18nProvider>,
    )

    // `queryAllByText` matches the rendered string and returns the element
    // that carries it, so report the id itself rather than its children.
    const rawIds = screen
      .queryAllByText(RAW_MESSAGE_ID)
      .map(node => node.props.children)

    expect({rawMessageIds: rawIds}).toEqual({rawMessageIds: []})

    for (const text of WELCOME_COPY) {
      expect(screen.queryByText(text)).not.toBeNull()
    }
  } finally {
    restore()
  }
})
