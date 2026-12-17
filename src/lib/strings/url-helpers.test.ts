import {describe, expect, it} from '@jest/globals'

import {APP_BASE_URL, getAppUrl} from '#/env/common'
import {
  createBskyAppAbsoluteUrl,
  createProxiedUrl,
  isAppDownloadUrl,
  isBskyAppUrl,
  isShortLink,
  isTrustedUrl,
  toBskyAppUrl,
  toShareUrl,
} from './url-helpers'

describe('configured app URLs', () => {
  it('recognizes only the configured origin as first-party', () => {
    expect(isBskyAppUrl(getAppUrl('/profile/alice'))).toBe(true)
    expect(isBskyAppUrl('https://chapchap.app/profile/alice')).toBe(false)
    expect(isBskyAppUrl('https://chapchap-web.vercel.app/profile/alice')).toBe(
      false,
    )
  })

  it('trusts first-party and relative routes, not deceptive hosts', () => {
    expect(isTrustedUrl(getAppUrl('/support/privacy'))).toBe(true)
    expect(isTrustedUrl('/support/privacy')).toBe(true)
    expect(isTrustedUrl('https://chapchap.app/support/privacy')).toBe(false)
    expect(isTrustedUrl('https://chapchapapp.vercel.app.example.com/')).toBe(
      false,
    )
  })

  it('builds app links on the configured host and preserves external URLs', () => {
    expect(toShareUrl('/profile/alice')).toBe(`${APP_BASE_URL}/profile/alice`)
    expect(toBskyAppUrl('/profile/alice')).toBe(`${APP_BASE_URL}/profile/alice`)
    expect(createBskyAppAbsoluteUrl('/profile/alice')).toBe(
      `${APP_BASE_URL}/profile/alice`,
    )

    const externalUrl = 'https://school.example/news'
    expect(toBskyAppUrl(externalUrl)).toBe(externalUrl)
    expect(createBskyAppAbsoluteUrl(externalUrl)).toBe(externalUrl)
  })

  it('does not redirect external links through a nonexistent app proxy', () => {
    const externalUrl = 'https://school.example/news'
    expect(createProxiedUrl(externalUrl)).toBe(externalUrl)
  })

  it('recognizes app download and short links on the configured host only', () => {
    expect(isAppDownloadUrl('/download')).toBe(true)
    expect(isAppDownloadUrl(`${APP_BASE_URL}/download`)).toBe(true)
    expect(isAppDownloadUrl('https://chapchap.app/download')).toBe(false)
    expect(isShortLink(`${APP_BASE_URL}/AbC123`)).toBe(true)
    expect(isShortLink('https://chapchap.app/AbC123')).toBe(false)
  })
})
