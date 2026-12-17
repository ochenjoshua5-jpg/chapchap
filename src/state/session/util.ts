import * as persisted from '#/state/persisted'
import {GUEST_HANDLE, isChapChapServiceUrl} from '#/lib/constants'
import {type PushTokenAccount} from '#/lib/notifications/notifications'
import {type SessionAccount} from './types'

export {isSessionExpired, isSignupQueued} from './session-data'

export function readLastActiveAccount() {
  const {currentAccount, accounts} = persisted.get('session')
  return accounts.find(a => a.did === currentAccount?.did)
}

/**
 * Capture valid ChapChap access tokens before logout so the device token can be
 * revoked without resuming or rotating the account's refresh token. Guest and
 * non-ChapChap sessions have no row in the ChapChap push-token table.
 */
export function getPushTokenAccounts(
  accounts: SessionAccount[],
): PushTokenAccount[] {
  return accounts.flatMap(account => {
    if (
      !account.accessJwt ||
      account.handle === GUEST_HANDLE ||
      !isChapChapServiceUrl(account.service)
    ) {
      return []
    }
    return [
      {
        accessToken: account.accessJwt,
        service: account.service,
        handle: account.handle,
      },
    ]
  })
}
