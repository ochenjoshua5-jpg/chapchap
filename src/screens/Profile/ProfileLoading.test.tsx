import {render, screen} from '@testing-library/react-native'

import {ProfileLoading, shouldShowProfileLoading} from './ProfileLoading'

jest.mock('react-native-safe-area-context', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  const {View} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {
    SafeAreaView: (props: React.ComponentProps<typeof View>) =>
      React.createElement(View, props),
  }
})
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
}))
jest.mock('#/components/Loader', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  const {View} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {
    Loader: ({size}: {size: string}) =>
      React.createElement(View, {
        testID: 'profileLoadingIndicator',
        accessibilityLabel: size,
      }),
  }
})

describe('profile loading state', () => {
  it('waits for handle resolution or the resolved profile, not a disabled profile query', () => {
    expect(
      shouldShowProfileLoading({isDidPending: true, isProfilePending: true}),
    ).toBe(true)
    expect(
      shouldShowProfileLoading({
        isDidPending: false,
        resolvedDid: 'did:plc:student',
        isProfilePending: true,
      }),
    ).toBe(true)
    expect(
      shouldShowProfileLoading({isDidPending: false, isProfilePending: true}),
    ).toBe(false)
    expect(
      shouldShowProfileLoading({
        isDidPending: false,
        resolvedDid: 'did:plc:student',
        isProfilePending: false,
      }),
    ).toBe(false)
  })

  it('renders an accessible full-screen loader', () => {
    render(<ProfileLoading />)

    expect(screen.getByTestId('profileLoadingScreen')).toBeTruthy()
    expect(
      screen.getByTestId('profileLoadingIndicator').props.accessibilityLabel,
    ).toBe('lg')
  })
})
