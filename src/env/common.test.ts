import {describe, expect, it} from '@jest/globals'

import {
  APP_BASE_URL,
  CONTACT_EMAIL,
  CONTACT_EMAIL_IS_PLACEHOLDER,
  getAppUrl,
  isPlaceholderContactEmail,
  normalizeAppBaseUrl,
} from './common'

describe('app URL configuration', () => {
  it('uses a normalized configured origin and has a stable default', () => {
    expect(normalizeAppBaseUrl(undefined)).toBe(
      'https://chapchapapp.vercel.app',
    )
    expect(APP_BASE_URL).toBe(
      normalizeAppBaseUrl(process.env.EXPO_PUBLIC_APP_BASE_URL),
    )
    expect(getAppUrl('/privacy')).toBe(`${APP_BASE_URL}/privacy`)
  })

  it('normalizes a valid configured URL to its origin', () => {
    expect(normalizeAppBaseUrl('https://school.example/app/')).toBe(
      'https://school.example',
    )
  })

  it.each([
    '',
    'not a url',
    'javascript:alert(1)',
    'https://user:pass@example.com',
  ])('falls back for invalid or unsafe URL configuration: %s', value => {
    expect(normalizeAppBaseUrl(value)).toBe('https://chapchapapp.vercel.app')
  })

  it('keeps app-generated URLs on the configured origin', () => {
    expect(getAppUrl('https://elsewhere.example/path')).toBe(
      'https://chapchapapp.vercel.app/https://elsewhere.example/path',
    )
    expect(getAppUrl('//elsewhere.example/path')).toBe(
      'https://chapchapapp.vercel.app/elsewhere.example/path',
    )
  })
})

describe('contact email configuration', () => {
  it('uses the configured address or a conspicuous placeholder', () => {
    const configured = process.env.EXPO_PUBLIC_CONTACT_EMAIL?.trim()
    expect(CONTACT_EMAIL).toBe(configured || 'CONTACT_EMAIL_NOT_CONFIGURED')
    expect(CONTACT_EMAIL_IS_PLACEHOLDER).toBe(
      isPlaceholderContactEmail(configured),
    )
  })

  it.each([
    undefined,
    '',
    'REPLACE_WITH_A_SCHOOL_CONTACT_EMAIL',
    'help@example.com',
  ])('recognizes an unconfigured placeholder: %s', value => {
    expect(isPlaceholderContactEmail(value)).toBe(true)
  })

  it('accepts a configured school-controlled address', () => {
    expect(isPlaceholderContactEmail('support@school.ug')).toBe(false)
  })
})
