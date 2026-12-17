import {isValidSchoolUsername, normalizeSchoolUsername} from './username'

describe('school username handles', () => {
  it('normalizes case and surrounding whitespace', () => {
    expect(normalizeSchoolUsername('  QA-Audit  ')).toBe('qa-audit')
  })

  it('rejects underscores and accepts hyphens', () => {
    expect(isValidSchoolUsername(normalizeSchoolUsername('qa_audit'))).toBe(
      false,
    )
    expect(isValidSchoolUsername(normalizeSchoolUsername('qa-audit'))).toBe(
      true,
    )
  })

  it('enforces migration 003 start, end, and 63-character rules', () => {
    expect(isValidSchoolUsername('-qa')).toBe(false)
    expect(isValidSchoolUsername('qa-')).toBe(false)
    expect(isValidSchoolUsername('a'.repeat(63))).toBe(true)
    expect(isValidSchoolUsername('a'.repeat(64))).toBe(false)
  })
})
