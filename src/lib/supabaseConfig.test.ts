import {describe, expect, it} from '@jest/globals'

import {
  assertSupabaseConfig,
  getMissingSupabaseEnv,
  MissingConfigError,
} from '#/lib/supabaseConfig'

/*
 * `jest/jestSetup.js` seeds harmless local values for both variables, the same
 * way a developer's `.env.local` would, so these run against a "configured"
 * bundle.
 */
describe('supabaseConfig', () => {
  it('reports no missing variables when the bundle has the configuration', () => {
    expect(getMissingSupabaseEnv()).toEqual([])
  })

  it('returns the configured Supabase client values', () => {
    const {url, anonKey} = assertSupabaseConfig()

    expect(url).toBe(process.env.EXPO_PUBLIC_SUPABASE_URL)
    expect(anonKey).toBe(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY)
  })

  it('describes missing configuration as a build problem with instructions', () => {
    const error = new MissingConfigError([
      'EXPO_PUBLIC_SUPABASE_URL',
      'EXPO_PUBLIC_SUPABASE_ANON_KEY',
    ])

    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe('MissingConfigError')
    expect(error.missing).toEqual([
      'EXPO_PUBLIC_SUPABASE_URL',
      'EXPO_PUBLIC_SUPABASE_ANON_KEY',
    ])
    expect(error.message).toContain('.env.local')
  })
})
