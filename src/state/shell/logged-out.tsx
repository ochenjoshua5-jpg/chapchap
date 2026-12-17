import {createContext, useContext, useMemo, useState} from 'react'

import {parsePasswordRecoveryUrl} from '#/chapchap-engine/auth-client'
import {useSession} from '#/state/session'
import {useActiveLanding} from '#/state/shell/landing'
import {IS_WEB} from '#/env'

type State = {
  showLoggedOut: boolean
  /**
   * Account did used to populate the login form when the logged out view is
   * shown.
   */
  requestedAccountSwitchTo?: string
  passwordRecovery?: {
    accessToken?: string
    hasLinkError: boolean
  }
}

type Controls = {
  /**
   * Show or hide the logged out view.
   */
  setShowLoggedOut: (show: boolean) => void
  /**
   * Shows the logged out view and drops the user into the login form using the
   * requested account.
   */
  requestSwitchToAccount: (props: {
    /**
     * The did of the account to populate the login form with.
     */
    requestedAccount?:
      (string & {}) | 'none' | 'new' | 'starterpack' | 'groupchat'
  }) => void
  /** Open the password-recovery form with a parsed one-time callback. */
  requestPasswordRecovery: (recovery: {
    accessToken?: string
    hasLinkError: boolean
  }) => void
  /** Clear an already-consumed recovery callback from application state. */
  clearPasswordRecovery: () => void
  /**
   * Clears the requested account so that next time the logged out view is
   * shown, no account is pre-populated.
   */
  clearRequestedAccount: () => void
}

const StateContext = createContext<State>({
  showLoggedOut: false,
  requestedAccountSwitchTo: undefined,
  passwordRecovery: undefined,
})
StateContext.displayName = 'LoggedOutStateContext'

const ControlsContext = createContext<Controls>({
  setShowLoggedOut: () => {},
  requestSwitchToAccount: () => {},
  requestPasswordRecovery: () => {},
  clearPasswordRecovery: () => {},
  clearRequestedAccount: () => {},
})
ControlsContext.displayName = 'LoggedOutControlsContext'

function getRequestedAccountFromLanding(
  landing: ReturnType<typeof useActiveLanding>,
  hasSession: boolean,
): string | undefined {
  if (hasSession || !landing) return undefined

  switch (landing.type) {
    case 'starterpack':
      return IS_WEB ? 'starterpack' : 'new'
    case 'groupchat':
      return 'groupchat'
    default:
      return undefined
  }
}

export function Provider({children}: React.PropsWithChildren<{}>) {
  const activeLanding = useActiveLanding()
  const {hasSession} = useSession()

  const webRecoveryCallback =
    IS_WEB && typeof window !== 'undefined'
      ? parsePasswordRecoveryUrl(window.location.href)
      : undefined
  const passwordRecovery = webRecoveryCallback?.isRecovery
    ? {
        accessToken: webRecoveryCallback.accessToken,
        hasLinkError: webRecoveryCallback.hasLinkError,
      }
    : undefined
  const requestedAccount = passwordRecovery
    ? 'password-recovery'
    : getRequestedAccountFromLanding(activeLanding, hasSession)

  const [state, setState] = useState<State>({
    showLoggedOut: Boolean(requestedAccount),
    requestedAccountSwitchTo: requestedAccount,
    passwordRecovery,
  })

  const controls = useMemo<Controls>(
    () => ({
      setShowLoggedOut(show) {
        setState(s => ({
          ...s,
          showLoggedOut: show,
        }))
      },
      requestSwitchToAccount({requestedAccount}) {
        setState(s => ({
          ...s,
          showLoggedOut: true,
          requestedAccountSwitchTo: requestedAccount,
          passwordRecovery: undefined,
        }))
      },
      requestPasswordRecovery(recovery) {
        setState(s => ({
          ...s,
          showLoggedOut: true,
          requestedAccountSwitchTo: 'password-recovery',
          passwordRecovery: recovery,
        }))
      },
      clearPasswordRecovery() {
        setState(s => ({
          ...s,
          passwordRecovery: undefined,
        }))
      },
      clearRequestedAccount() {
        setState(s => ({
          ...s,
          requestedAccountSwitchTo: undefined,
          passwordRecovery: undefined,
        }))
      },
    }),
    [setState],
  )

  return (
    <StateContext.Provider value={state}>
      <ControlsContext.Provider value={controls}>
        {children}
      </ControlsContext.Provider>
    </StateContext.Provider>
  )
}

export function useLoggedOutView() {
  return useContext(StateContext)
}

export function useLoggedOutViewControls() {
  return useContext(ControlsContext)
}
