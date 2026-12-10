import {buildStamp, formatBuildDate, shortCommit} from '#/lib/buildInfo'

describe('formatBuildDate', () => {
  it('renders YYMMDDHH as a UTC date a human can compare with a commit', () => {
    expect(formatBuildDate(26120811)).toBe('2026-12-08 11:00 UTC')
    expect(formatBuildDate(25010100)).toBe('2025-01-01 00:00 UTC')
  })

  it('returns null for an unstamped build', () => {
    expect(formatBuildDate(0)).toBeNull()
    expect(formatBuildDate(Number.NaN)).toBeNull()
    expect(formatBuildDate(-26010100)).toBeNull()
  })

  it('returns null rather than rendering nonsense', () => {
    // seven and nine digits are not the documented format
    expect(formatBuildDate(2612081)).toBeNull()
    expect(formatBuildDate(2026120811)).toBeNull()
    // impossible month, day and hour
    expect(formatBuildDate(26130811)).toBeNull()
    expect(formatBuildDate(26120011)).toBeNull()
    expect(formatBuildDate(26124011)).toBeNull()
    expect(formatBuildDate(26120824)).toBeNull()
  })
})

describe('shortCommit', () => {
  it('matches the 7 characters git prints', () => {
    expect(shortCommit('9f2c1ab3d4e5f6')).toBe('9f2c1ab')
  })

  it('keeps the "dev" placeholder visible instead of trimming it', () => {
    expect(shortCommit('dev')).toBe('dev')
    expect(shortCommit('')).toBe('dev')
  })
})

describe('buildStamp', () => {
  it('joins version, commit and date', () => {
    expect(buildStamp('v1.140.0', '9f2c1ab', '2026-12-08 11:00 UTC')).toBe(
      'v1.140.0 · 9f2c1ab · 2026-12-08 11:00 UTC',
    )
  })

  it('says the build is unstamped instead of showing an empty slot', () => {
    expect(buildStamp('v1.140.0', 'dev', null)).toBe(
      'v1.140.0 · dev · unstamped build',
    )
  })
})
