import {
  ACCESS_CODE_EXPIRED_MESSAGE,
  ACCESS_CODE_LOCKED_MESSAGE,
  ACCESS_CODE_REJECTED_MESSAGE,
  ACCESS_CODE_WRONG_SCHOOL_MESSAGE,
  ACCESS_CODE_REQUIRED_MESSAGE,
  ACCESS_CODE_TRIAL_ONLY_MESSAGE,
  isUniversalAccessCode,
  normalizeAccessCode,
  UNIVERSAL_ACCESS_CODE,
} from './accessCode'

describe('normalizeAccessCode', () => {
  it('trims surrounding spaces', () => {
    expect(normalizeAccessCode('  123abc  ')).toBe('123abc')
    expect(normalizeAccessCode('\t123abc\n')).toBe('123abc')
  })

  it('lowercases mixed-case codes', () => {
    expect(normalizeAccessCode('123ABC')).toBe('123abc')
    expect(normalizeAccessCode('AbC123')).toBe('abc123')
  })

  it('trims and lowercases together', () => {
    expect(normalizeAccessCode('  AbC123 ')).toBe('abc123')
  })

  it('returns an empty string for empty and whitespace-only input', () => {
    expect(normalizeAccessCode('')).toBe('')
    expect(normalizeAccessCode('   ')).toBe('')
  })

  it('leaves an already-normalised code unchanged', () => {
    expect(normalizeAccessCode('123abc')).toBe('123abc')
  })

  it('does not touch characters inside the code', () => {
    // Only the ends are trimmed: an embedded space is part of the code and the
    // server will reject it rather than have the app silently "fix" it.
    expect(normalizeAccessCode('12 3abc')).toBe('12 3abc')
  })
})

describe('access code copy', () => {
  it('uses the exact wording the UI must show', () => {
    expect(ACCESS_CODE_REJECTED_MESSAGE).toBe(
      'That access code is incorrect. Check it with your school and try again.',
    )
    expect(ACCESS_CODE_REQUIRED_MESSAGE).toBe('Enter your school access code.')
    expect(ACCESS_CODE_WRONG_SCHOOL_MESSAGE).toBe(
      'That code belongs to a different school. Select the school it was issued for.',
    )
    expect(ACCESS_CODE_EXPIRED_MESSAGE).toBe(
      'That access code has expired. Ask your school for a current code.',
    )
    expect(ACCESS_CODE_LOCKED_MESSAGE).toBe(
      'Too many attempts. Wait 15 minutes, then try again.',
    )
  })

  it('never reuses the lockout line for a plain rejection', () => {
    expect(ACCESS_CODE_LOCKED_MESSAGE).not.toBe(ACCESS_CODE_REJECTED_MESSAGE)
  })
})

describe('the universal access code', () => {
  it('is 123abc', () => {
    expect(UNIVERSAL_ACCESS_CODE).toBe('123abc')
  })

  it('is recognised after trimming and case-folding', () => {
    for (const typed of ['123abc', '123ABC', ' 123abc ', '\t123AbC\n']) {
      expect(isUniversalAccessCode(typed)).toBe(true)
    }
  })

  it('does not match anything else', () => {
    for (const typed of ['', '   ', '123ab', '123abcd', '123 abc', 'trial']) {
      expect(isUniversalAccessCode(typed)).toBe(false)
    }
  })

  it('keeps the trial-only wording for the signup path', () => {
    expect(ACCESS_CODE_TRIAL_ONLY_MESSAGE).toBe(
      'The trial code works for browsing. To create an account, use your school’s own access code.',
    )
  })
})
