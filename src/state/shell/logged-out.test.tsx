import {fireEvent, render, screen} from '@testing-library/react-native'
import {Pressable, Text} from 'react-native'

import {
  Provider,
  useLoggedOutView,
  useLoggedOutViewControls,
} from './logged-out'

jest.mock('#/state/session', () => ({useSession: () => ({hasSession: true})}))
jest.mock('#/state/shell/landing', () => ({useActiveLanding: () => undefined}))
jest.mock('#/env', () => ({IS_WEB: true}))

function setWindowHref(href: string) {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {location: {href}},
  })
}

function LoggedOutViewProbe() {
  const state = useLoggedOutView()
  const {
    clearPasswordRecovery,
    requestPasswordRecovery,
    requestSwitchToAccount,
  } = useLoggedOutViewControls()
  return (
    <>
      <Text testID="loggedOutRequestState">
        {`${state.showLoggedOut}:${state.requestedAccountSwitchTo ?? ''}`}
      </Text>
      <Text testID="passwordRecoveryState">
        {state.passwordRecovery?.accessToken ?? ''}
      </Text>
      <Pressable
        testID="createAccountRequest"
        onPress={() => requestSwitchToAccount({requestedAccount: 'new'})}>
        <Text>Create account</Text>
      </Pressable>
      <Pressable
        testID="passwordRecoveryRequest"
        onPress={() =>
          requestPasswordRecovery({
            accessToken: 'native-recovery-token',
            hasLinkError: false,
          })
        }>
        <Text>Open password recovery</Text>
      </Pressable>
      <Pressable testID="clearPasswordRecovery" onPress={clearPasswordRecovery}>
        <Text>Clear password recovery</Text>
      </Pressable>
    </>
  )
}

test('a recovery callback opens the logged-out form even when a session exists', () => {
  setWindowHref(
    'https://app.example.test/#access_token=recovery-token&type=recovery',
  )
  render(
    <Provider>
      <LoggedOutViewProbe />
    </Provider>,
  )

  expect(screen.getByTestId('loggedOutRequestState').props.children).toBe(
    'true:password-recovery',
  )
})

test('a recovery intent retains the token only until the login form consumes it', () => {
  setWindowHref('https://app.example.test/')
  render(
    <Provider>
      <LoggedOutViewProbe />
    </Provider>,
  )

  fireEvent.press(screen.getByTestId('passwordRecoveryRequest'))
  expect(screen.getByTestId('loggedOutRequestState').props.children).toBe(
    'true:password-recovery',
  )
  expect(screen.getByTestId('passwordRecoveryState').props.children).toBe(
    'native-recovery-token',
  )

  fireEvent.press(screen.getByTestId('clearPasswordRecovery'))
  expect(screen.getByTestId('passwordRecoveryState').props.children).toBe('')
})

test('a create-account request opens the logged-out view in signup mode', () => {
  setWindowHref('https://app.example.test/')
  render(
    <Provider>
      <LoggedOutViewProbe />
    </Provider>,
  )

  expect(screen.getByTestId('loggedOutRequestState').props.children).toBe(
    'false:',
  )
  fireEvent.press(screen.getByTestId('createAccountRequest'))
  expect(screen.getByTestId('loggedOutRequestState').props.children).toBe(
    'true:new',
  )
})
