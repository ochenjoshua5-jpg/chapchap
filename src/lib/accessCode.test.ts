import {
  ACCESS_CODE_EXPIRED_MESSAGE,
  ACCESS_CODE_LOCKED_MESSAGE,
  ACCESS_CODE_REJECTED_MESSAGE,
  ACCESS_CODE_REQUIRED_MESSAGE,
  ACCESS_CODE_WRONG_SCHOOL_MESSAGE,
  normalizeAccessCode,
} from './accessCode'

describe('normalizeAccessCode', () => {
  it('trims surrounding spaces', () => {
    expect(normalizeAccessCode('  school7x  ')).toBe('school7x')
    expect(normalizeAccessCode('\tschool7x\n')).toBe('school7x')
  })

  it('lowercases mixed-case codes', () => {
    expect(normalizeAccessCode('SCHOOL7X')).toBe('school7x')
    expect(normalizeAccessCode('AbC789')).toBe('abc789')
  })

  it('trims and lowercases together', () => {
    expect(normalizeAccessCode('  AbC789 ')).toBe('abc789')
  })

  it('returns an empty string for empty and whitespace-only input', () => {
    expect(normalizeAccessCode('')).toBe('')
    expect(normalizeAccessCode('   ')).toBe('')
  })

  it('leaves an already-normalised code unchanged', () => {
    expect(normalizeAccessCode('school7x')).toBe('school7x')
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
