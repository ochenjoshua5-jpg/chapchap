import {setupI18n} from '@lingui/core'
import {I18nProvider} from '@lingui/react'
import {fireEvent, render, screen, waitFor} from '@testing-library/react-native'

import {updatePassword} from '#/chapchap-engine/auth-client'
import {SetNewPasswordForm} from './SetNewPasswordForm'

const mockMetric = jest.fn()
const i18n = setupI18n({locale: 'en', messages: {en: {}}})

jest.mock('#/chapchap-engine/auth-client', () => ({
  updatePassword: jest.fn(),
}))
jest.mock('#/analytics', () => ({
  useAnalytics: () => ({metric: mockMetric}),
}))
jest.mock('#/lib/strings/errors', () => ({isNetworkError: () => false}))
jest.mock('#/logger', () => ({logger: {warn: jest.fn()}}))
jest.mock('#/alf', () => ({
  useTheme: () => ({palette: {negative_500: 'red'}}),
}))
jest.mock('#/components/auth', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  const {Pressable, Text, View} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {
    AuthScreen: ({
      children,
      subtitle,
      testID,
      title,
    }: {
      children?: React.ReactNode
      subtitle?: React.ReactNode
      testID: string
      title?: React.ReactNode
    }) => React.createElement(View, {testID}, title, subtitle, children),
    PrimaryButton: ({
      children,
      label,
      onPress,
      testID,
    }: {
      children?: React.ReactNode
      label: string
      onPress?: () => void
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
        children ?? React.createElement(Text, null, label),
      ),
  }
})
jest.mock('#/components/forms/PasswordField', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  const {TextInput} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {
    PasswordField: ({label, ...props}: {label: string}) =>
      React.createElement(TextInput, {
        ...props,
        accessibilityLabel: label,
      } as never),
  }
})
jest.mock('#/components/forms/TextField', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  const {Text} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {
    LabelText: ({children}: {children?: React.ReactNode}) =>
      React.createElement(Text, null, children),
  }
})
jest.mock('#/components/Typography', () => {
  const {Text} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {Text}
})

const mockUpdatePassword = jest.mocked(updatePassword)

function renderForm(props: React.ComponentProps<typeof SetNewPasswordForm>) {
  return render(
    <I18nProvider i18n={i18n}>
      <SetNewPasswordForm {...props} />
    </I18nProvider>,
  )
}

describe('SetNewPasswordForm', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockUpdatePassword.mockResolvedValue(undefined)
  })

  it('shows the expired-link recovery action when the callback has no token', () => {
    const onRequestAnotherLink = jest.fn()
    renderForm({
      error:
        'This password reset link is invalid or expired. Request a new one.',
      recoveryToken: undefined,
      setError: jest.fn(),
      onRequestAnotherLink,
      onPasswordSet: jest.fn(),
    })

    expect(screen.getByTestId('setNewPasswordForm')).toBeTruthy()
    expect(screen.getByText(/invalid or expired/)).toBeTruthy()
    fireEvent.press(screen.getByTestId('requestAnotherPasswordResetLinkButton'))
    expect(onRequestAnotherLink).toHaveBeenCalledTimes(1)
    expect(mockUpdatePassword).not.toHaveBeenCalled()
  })

  it('rejects a password shorter than the app minimum without consuming the token', () => {
    const setError = jest.fn()
    renderForm({
      error: '',
      recoveryToken: 'one-time-recovery-token',
      setError,
      onRequestAnotherLink: jest.fn(),
      onPasswordSet: jest.fn(),
    })

    fireEvent.changeText(screen.getByTestId('newPasswordInput'), 'short')
    fireEvent.press(screen.getByTestId('setNewPasswordNextButton'))

    expect(setError).toHaveBeenCalledWith('Use at least 8 characters.')
    expect(mockUpdatePassword).not.toHaveBeenCalled()
  })

  it('keeps a weak-password rejection separate from an expired recovery link', async () => {
    const setError = jest.fn()
    mockUpdatePassword.mockRejectedValue(
      Object.assign(new Error('Choose a stronger password.'), {
        code: 'WeakPassword',
      }),
    )
    renderForm({
      error: '',
      recoveryToken: 'one-time-recovery-token',
      setError,
      onRequestAnotherLink: jest.fn(),
      onPasswordSet: jest.fn(),
    })

    fireEvent.changeText(
      screen.getByTestId('newPasswordInput'),
      'eight-char-password',
    )
    fireEvent.press(screen.getByTestId('setNewPasswordNextButton'))

    await waitFor(() => {
      expect(setError).toHaveBeenCalledWith('Choose a stronger password.')
    })
  })

  it('updates the password with the recovery token and finishes the flow', async () => {
    const onPasswordSet = jest.fn()
    renderForm({
      error: '',
      recoveryToken: 'one-time-recovery-token',
      setError: jest.fn(),
      onRequestAnotherLink: jest.fn(),
      onPasswordSet,
    })

    fireEvent.changeText(screen.getByTestId('newPasswordInput'), 'new-password')
    fireEvent.press(screen.getByTestId('setNewPasswordNextButton'))

    await waitFor(() => {
      expect(mockUpdatePassword).toHaveBeenCalledWith(
        'one-time-recovery-token',
        'new-password',
      )
      expect(onPasswordSet).toHaveBeenCalledTimes(1)
    })
  })
})
