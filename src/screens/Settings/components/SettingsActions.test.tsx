import {setupI18n} from '@lingui/core'
import {I18nProvider} from '@lingui/react'
import {fireEvent, render, screen} from '@testing-library/react-native'

import {
  AddAccountRow,
  GuestCreateAccountRow,
  SettingsSignOutRow,
} from './SettingsActions'

const mockAccount = {did: 'did:plc:guest'}
const mockRequestSwitchToAccount = jest.fn()
const mockSetShowLoggedOut = jest.fn()
const mockCloseEverything = jest.fn()
const mockRemoveAccount = jest.fn()
const mockLogoutCurrentAccount = jest.fn()
const mockLogoutEveryAccount = jest.fn()
const mockOpenSignOutPrompt = jest.fn()
const mockI18n = setupI18n({locale: 'en', messages: {en: {}}})

jest.mock('#/state/session', () => ({
  useSession: () => ({currentAccount: mockAccount}),
  useSessionApi: () => ({
    removeAccount: mockRemoveAccount,
    logoutCurrentAccount: mockLogoutCurrentAccount,
    logoutEveryAccount: mockLogoutEveryAccount,
  }),
}))
jest.mock('#/state/shell/logged-out', () => ({
  useLoggedOutViewControls: () => ({
    requestSwitchToAccount: mockRequestSwitchToAccount,
    setShowLoggedOut: mockSetShowLoggedOut,
  }),
}))
jest.mock('#/state/util', () => ({
  useCloseAllActiveElements: () => mockCloseEverything,
}))
jest.mock('#/components/Prompt', () => ({
  usePromptControl: () => ({open: mockOpenSignOutPrompt}),
  Basic: () => null,
}))
jest.mock('./SettingsList', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  const {Pressable, Text, View} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {
    PressableItem: ({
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
    ItemIcon: () => null,
    ItemText: ({children}: {children?: React.ReactNode}) =>
      React.createElement(Text, null, children),
    Divider: () => React.createElement(View),
  }
})
jest.mock('#/components/icons/Person', () => ({
  PersonPlus_Stroke2_Corner2_Rounded: () => null,
}))

function renderWithI18n(children: React.ReactNode) {
  return render(<I18nProvider i18n={mockI18n}>{children}</I18nProvider>)
}

describe('Settings account actions', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('opens the signup form and closes active elements for a guest', () => {
    renderWithI18n(<GuestCreateAccountRow />)

    fireEvent.press(screen.getByRole('button', {name: 'Create account'}))

    expect(mockRequestSwitchToAccount).toHaveBeenCalledWith({
      requestedAccount: 'new',
    })
    expect(mockCloseEverything).toHaveBeenCalledTimes(1)
  })

  it('removes only a guest account when leaving from Settings', () => {
    renderWithI18n(<SettingsSignOutRow isGuest />)

    fireEvent.press(screen.getByRole('button', {name: 'Leave guest mode'}))

    expect(mockRemoveAccount).toHaveBeenCalledWith(mockAccount)
    expect(mockLogoutCurrentAccount).not.toHaveBeenCalled()
    expect(mockOpenSignOutPrompt).not.toHaveBeenCalled()
  })

  it('keeps signed-in sign out behind the existing confirmation prompt', () => {
    renderWithI18n(<SettingsSignOutRow isGuest={false} />)

    fireEvent.press(screen.getByRole('button', {name: 'Sign out'}))

    expect(mockOpenSignOutPrompt).toHaveBeenCalledTimes(1)
    expect(mockRemoveAccount).not.toHaveBeenCalled()
  })

  it('opens the logged-out view for a signed-in add-account action', () => {
    renderWithI18n(<AddAccountRow />)

    fireEvent.press(screen.getByRole('button', {name: 'Add another account'}))

    expect(mockSetShowLoggedOut).toHaveBeenCalledWith(true)
    expect(mockCloseEverything).toHaveBeenCalledTimes(1)
  })
})
