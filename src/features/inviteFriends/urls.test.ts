import {describe, expect, it} from '@jest/globals'

import {APP_BASE_URL, getAppUrl} from '#/env/common'
import {getInviteDisplayUrl, getInviteShareUrl} from './urls'

describe('invite URLs', () => {
  describe('getInviteShareUrl', () => {
    it('returns the configured app origin and profile route', () => {
      expect(getInviteShareUrl('alice.school.ug')).toBe(
        getAppUrl('/profile/alice.school.ug'),
      )
    })

    it('preserves custom domains', () => {
      expect(getInviteShareUrl('thepope.dev')).toBe(
        getAppUrl('/profile/thepope.dev'),
      )
    })

    it('strips a leading @ if present', () => {
      expect(getInviteShareUrl('@alice.school.ug')).toBe(
        getAppUrl('/profile/alice.school.ug'),
      )
    })

    it('passes the handle through verbatim (handles are API-normalized, like makeProfileLink)', () => {
      expect(getInviteShareUrl('Alice.School.Ug')).toBe(
        getAppUrl('/profile/Alice.School.Ug'),
      )
    })

    it('returns empty string for empty handle', () => {
      expect(getInviteShareUrl('')).toBe('')
      expect(getInviteShareUrl('@')).toBe('')
    })
  })

  describe('getInviteDisplayUrl', () => {
    it('returns the scheme-stripped canonical profile URL', () => {
      expect(getInviteDisplayUrl('danielle.school.ug')).toBe(
        `${APP_BASE_URL.replace(/^https?:\/\//, '')}/profile/danielle.school.ug`,
      )
    })

    it('uses the bare handle when there is no dot', () => {
      expect(getInviteDisplayUrl('alice')).toBe(
        `${APP_BASE_URL.replace(/^https?:\/\//, '')}/profile/alice`,
      )
    })

    it('passes the handle through verbatim', () => {
      expect(getInviteDisplayUrl('Danielle.School.Ug')).toBe(
        `${APP_BASE_URL.replace(/^https?:\/\//, '')}/profile/Danielle.School.Ug`,
      )
    })

    it('strips a leading @ if present', () => {
      expect(getInviteDisplayUrl('@alice.school.ug')).toBe(
        `${APP_BASE_URL.replace(/^https?:\/\//, '')}/profile/alice.school.ug`,
      )
    })

    it('returns empty string for empty handle', () => {
      expect(getInviteDisplayUrl('')).toBe('')
      expect(getInviteDisplayUrl('@')).toBe('')
    })

    it('mirrors getInviteShareUrl exactly minus the scheme', () => {
      expect(getInviteDisplayUrl('alice.school.ug')).toBe(
        getInviteShareUrl('alice.school.ug').replace(/^https?:\/\//, ''),
      )
    })
  })
})
