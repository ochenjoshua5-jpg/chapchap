import {describe, expect, it} from '@jest/globals'

import {
  CHAPCHAP_WEB_ORIGIN,
  getInviteDisplayUrl,
  getInviteShareUrl,
} from './urls'

describe('invite URLs', () => {
  describe('getInviteShareUrl', () => {
    it('returns the canonical profile URL for a handle', () => {
      expect(getInviteShareUrl('alice.bsky.social')).toBe(
        'https://chapchapapp.vercel.app/profile/alice.bsky.social',
      )
    })

    it('preserves custom domains', () => {
      expect(getInviteShareUrl('thepope.dev')).toBe(
        'https://chapchapapp.vercel.app/profile/thepope.dev',
      )
    })

    it('strips a leading @ if present', () => {
      expect(getInviteShareUrl('@alice.bsky.social')).toBe(
        'https://chapchapapp.vercel.app/profile/alice.bsky.social',
      )
    })

    it('passes the handle through verbatim (handles are API-normalized, like makeProfileLink)', () => {
      expect(getInviteShareUrl('Alice.Bsky.Social')).toBe(
        'https://chapchapapp.vercel.app/profile/Alice.Bsky.Social',
      )
    })

    it('returns empty string for empty handle (EDGE-001)', () => {
      expect(getInviteShareUrl('')).toBe('')
      expect(getInviteShareUrl('@')).toBe('')
    })
  })

  describe('getInviteDisplayUrl', () => {
    it('returns the scheme-stripped canonical profile URL', () => {
      expect(getInviteDisplayUrl('danielle.bsky.team')).toBe(
        'chapchapapp.vercel.app/profile/danielle.bsky.team',
      )
    })

    it('uses the bare handle when there is no dot', () => {
      expect(getInviteDisplayUrl('alice')).toBe(
        'chapchapapp.vercel.app/profile/alice',
      )
    })

    it('passes the handle through verbatim (handles are API-normalized, like makeProfileLink)', () => {
      expect(getInviteDisplayUrl('Danielle.bsky.team')).toBe(
        'chapchapapp.vercel.app/profile/Danielle.bsky.team',
      )
    })

    it('strips a leading @ if present', () => {
      expect(getInviteDisplayUrl('@alice.bsky.social')).toBe(
        'chapchapapp.vercel.app/profile/alice.bsky.social',
      )
    })

    it('returns empty string for empty handle (EDGE-001)', () => {
      expect(getInviteDisplayUrl('')).toBe('')
      expect(getInviteDisplayUrl('@')).toBe('')
    })

    it('mirrors getInviteShareUrl exactly minus the scheme', () => {
      expect(getInviteDisplayUrl('alice.bsky.social')).toBe(
        getInviteShareUrl('alice.bsky.social').replace(/^https:\/\//, ''),
      )
    })
  })

  describe('CHAPCHAP_WEB_ORIGIN', () => {
    it('is the host that actually serves the app', () => {
      expect(CHAPCHAP_WEB_ORIGIN).toBe('https://chapchapapp.vercel.app')
    })

    it('never emits links to chapchap.app, which belongs to another product', () => {
      const urls = [getInviteShareUrl('alice'), getInviteDisplayUrl('alice')]
      for (const url of urls) {
        expect(url).not.toMatch(/(^|[/.])chapchap\.app\b/)
      }
    })
  })
})
