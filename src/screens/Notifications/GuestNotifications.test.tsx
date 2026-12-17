import {setupI18n} from '@lingui/core'
import {I18nProvider} from '@lingui/react'
import {fireEvent, render, screen} from '@testing-library/react-native'

import {GuestNotificationsView} from './GuestNotificationsView'

const mockRequestSwitchToAccount = jest.fn()
const mockRemoveAccount = jest.fn()
const mockGuestAccount = {did: 'did:plc:guest'}
const mockI18n = setupI18n({locale: 'en', messages: {en: {}}})

jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
}))
jest.mock('#/env', () => ({IS_NATIVE: false}))
jest.mock('#/state/session', () => ({
  useSession: () => ({currentAccount: mockGuestAccount}),
  useSessionApi: () => ({removeAccount: mockRemoveAccount}),
}))
jest.mock('#/state/shell/logged-out', () => ({
  useLoggedOutViewControls: () => ({
    requestSwitchToAccount: mockRequestSwitchToAccount,
  }),
}))
jest.mock('#/components/Layout', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  const {Text, View} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {
    Screen: ({
      children,
      testID,
    }: {
      children?: React.ReactNode
      testID?: string
    }) => React.createElement(View, {testID}, children),
    Center: ({children}: {children?: React.ReactNode}) =>
      React.createElement(View, null, children),
    Header: {
      Outer: ({children}: {children?: React.ReactNode}) =>
        React.createElement(View, null, children),
      Content: ({children}: {children?: React.ReactNode}) =>
        React.createElement(View, null, children),
      TitleText: ({children}: {children?: React.ReactNode}) =>
        React.createElement(Text, null, children),
    },
  }
})
jest.mock('#/components/Button', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  const {Pressable, Text} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {
    Button: ({
      children,
      label,
      onPress,
      testID,
    }: {
      children?: React.ReactNode
      label: string
      onPress: () => void
      testID?: string
    }) =>
      React.createElement(
        Pressable,
        {
          accessibilityRole: 'button',
          accessibilityLabel: label,
          onPress,
          testID,
        },
        children,
      ),
    ButtonText: ({children}: {children?: React.ReactNode}) =>
      React.createElement(Text, null, children),
  }
})
jest.mock('#/components/Typography', () => {
  const {Text} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {Text}
})

function renderGuestNotifications() {
  return render(
    <I18nProvider i18n={mockI18n}>
      <GuestNotificationsView />
    </I18nProvider>,
  )
}

describe('guest Notifications', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('offers account creation', () => {
    renderGuestNotifications()

    fireEvent.press(screen.getByTestId('guestNotificationsSignUpButton'))

    expect(mockRequestSwitchToAccount).toHaveBeenCalledWith({
      requestedAccount: 'new',
    })
  })

  it('leaves guest mode by removing only the guest session', () => {
    renderGuestNotifications()

    fireEvent.press(screen.getByTestId('leaveGuestModeButton'))

    expect(mockRemoveAccount).toHaveBeenCalledWith(mockGuestAccount)
  })
})
