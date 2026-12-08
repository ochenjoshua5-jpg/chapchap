/**
 * Supabase client configuration shared by the app and the ChapChap engine.
 *
 * Kept free of React Native imports so the engine modules (which are also
 * exercised by node-side tests) can use it.
 *
 * Both values are inlined into the JS bundle by Expo at build time, so whether
 * they are present is a property of the build, not of the device: a build made
 * without them can never reach the backend, and every client constructor fails
 * immediately instead of producing requests to `https://` or `new URL('')`.
 *
 * The variables are read with static `process.env.X` member expressions on
 * purpose: Expo only inlines values accessed that way, so a dynamic lookup
 * would always read `undefined` in a production bundle.
 */

/**
 * Thrown when the app runs without the Supabase client configuration. It is a
 * build-time mistake, not a user error, so the startup error screen explains
 * how to fix the build instead of offering a retry.
 */
export class MissingConfigError extends Error {
  readonly missing: string[]

  constructor(missing: string[] = getMissingSupabaseEnv()) {
    super(
      `Missing required ChapChap backend configuration: ${missing.join(', ')}. ` +
        'For local development, copy .env.example to .env.local and set the ' +
        'project URL and client-safe anon/publishable key. For CI builds, add ' +
        'the same names as repository secrets so the build can inline them.',
    )
    this.name = 'MissingConfigError'
    this.missing = missing
  }
}

/** Names of the Supabase variables missing from this bundle, if any. */
export function getMissingSupabaseEnv(): string[] {
  return [
    !process.env.EXPO_PUBLIC_SUPABASE_URL && 'EXPO_PUBLIC_SUPABASE_URL',
    !process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY &&
      'EXPO_PUBLIC_SUPABASE_ANON_KEY',
  ].filter((v): v is string => Boolean(v))
}

/**
 * Returns the Supabase client configuration, or throws a
 * {@link MissingConfigError} when the bundle was built without it.
 */
export function assertSupabaseConfig(): {url: string; anonKey: string} {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anonKey) {
    throw new MissingConfigError(getMissingSupabaseEnv())
  }
  return {url, anonKey}
}
