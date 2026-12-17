import {CHAPCHAP_SERVICE, GUEST_HANDLE} from '#/lib/constants'
import {type SessionAccount} from './types'
import {getPushTokenAccounts} from './util'

jest.mock('#/state/persisted', () => ({get: jest.fn()}))

function makeAccount(overrides: Partial<SessionAccount> = {}): SessionAccount {
  return {
    service: `${CHAPCHAP_SERVICE}/`,
    did: 'did:plc:abcdefghijklmnopqrstuvwx',
    handle: 'student.school.test',
    accessJwt: 'chapchap-access-token',
    refreshJwt: 'chapchap-refresh-token',
    ...overrides,
  }
}

test('push revocation uses only live ChapChap accounts, never guests or other services', () => {
  const accounts = [
    makeAccount(),
    makeAccount({
      handle: GUEST_HANDLE,
      accessJwt: 'guest-access-token',
    }),
    makeAccount({
      service: 'https://bsky.social',
      accessJwt: 'other-service-token',
    }),
    makeAccount({accessJwt: undefined}),
  ]

  expect(getPushTokenAccounts(accounts)).toEqual([
    {
      accessToken: 'chapchap-access-token',
      service: `${CHAPCHAP_SERVICE}/`,
      handle: 'student.school.test',
    },
  ])
})
