import {
  ACCESS_CODE_LOCKED_MESSAGE,
  ACCESS_CODE_REJECTED_MESSAGE,
  ACCESS_CODE_REQUIRED_MESSAGE,
  normalizeAccessCode,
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
      'That school access code was not accepted. Check it and try again.',
    )
    expect(ACCESS_CODE_REQUIRED_MESSAGE).toBe('Enter your school access code.')
    expect(ACCESS_CODE_LOCKED_MESSAGE).toBe(
      'Too many attempts. Wait 15 minutes, then try again.',
    )
  })

  it('never reuses the lockout line for a plain rejection', () => {
    expect(ACCESS_CODE_LOCKED_MESSAGE).not.toBe(ACCESS_CODE_REJECTED_MESSAGE)
  })
})
