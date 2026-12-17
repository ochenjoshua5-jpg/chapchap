import {setupI18n} from '@lingui/core'
import {I18nProvider} from '@lingui/react'
import {fireEvent, render, screen, waitFor} from '@testing-library/react-native'

import {deleteMyAccount} from '#/chapchap-engine/auth-client'
import {DeleteChapChapAccountDialog} from './DeleteChapChapAccountDialog'

const mockAccount = {
  did: 'did:plc:student',
  handle: 'student.naalya.ug',
  accessJwt: 'current-access-token',
}
const mockRemoveAccount = jest.fn()
const mockDelete = jest.mocked(deleteMyAccount)
const mockI18n = setupI18n({locale: 'en', messages: {en: {}}})

jest.mock('#/chapchap-engine/auth-client', () => ({
  deleteMyAccount: jest.fn(),
}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  useTheme: () => ({
    atoms: {bg: {}, text: {}},
    palette: {contrast_200: '#ccc', negative_500: '#c00'},
  }),
}))
jest.mock('#/state/session', () => ({
  useSession: () => ({currentAccount: mockAccount}),
  useSessionApi: () => ({removeAccount: mockRemoveAccount}),
}))
jest.mock('#/components/Dialog', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  return {
    Outer: ({children}: {children?: React.ReactNode}) =>
      React.createElement(React.Fragment, null, children),
    ScrollableInner: ({children}: {children?: React.ReactNode}) =>
      React.createElement(React.Fragment, null, children),
  }
})
jest.mock('#/components/Button', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  const {Pressable, Text} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {
    Button: ({
      children,
      disabled,
      label,
      onPress,
      testID,
    }: {
      children?: React.ReactNode
      disabled?: boolean
      label: string
      onPress: () => void
      testID?: string
    }) =>
      React.createElement(
        Pressable,
        {
          accessibilityRole: 'button',
          accessibilityLabel: label,
          disabled,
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

function renderDialog(control: {close: (callback?: () => void) => void}) {
  return render(
    <I18nProvider i18n={mockI18n}>
      <DeleteChapChapAccountDialog control={control as never} />
    </I18nProvider>,
  )
}

describe('DeleteChapChapAccountDialog', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockDelete.mockResolvedValue(undefined)
  })

  it('requires the account handle before calling the scoped deletion API', async () => {
    const close = jest.fn((callback?: () => void) => callback?.())
    renderDialog({close})

    expect(
      screen.getByRole('button', {
        name: 'Permanently delete account',
        disabled: true,
      }),
    ).toBeTruthy()
    expect(mockDelete).not.toHaveBeenCalled()

    fireEvent.changeText(
      screen.getByTestId('deleteAccountHandleConfirmation'),
      '@STUDENT.NAALYA.UG',
    )
    const confirm = screen.getByRole('button', {
      name: 'Permanently delete account',
      disabled: false,
    })
    fireEvent.press(confirm)

    await waitFor(() => {
      expect(mockDelete).toHaveBeenCalledWith('current-access-token')
      expect(close).toHaveBeenCalledTimes(1)
      expect(mockRemoveAccount).toHaveBeenCalledWith(mockAccount)
    })
  })

  it('keeps the account in place and shows an error when deletion fails', async () => {
    mockDelete.mockRejectedValue(new Error('Deletion failed'))
    const close = jest.fn()
    renderDialog({close})

    fireEvent.changeText(
      screen.getByTestId('deleteAccountHandleConfirmation'),
      'student.naalya.ug',
    )
    fireEvent.press(screen.getByTestId('confirmDeleteChapChapAccountButton'))

    await waitFor(() => {
      expect(screen.getByText('Deletion failed')).toBeTruthy()
    })
    expect(close).not.toHaveBeenCalled()
    expect(mockRemoveAccount).not.toHaveBeenCalled()
  })
})
