import {type DidString} from '@atproto/syntax'

import packageJson from '#/../package.json'

const DEFAULT_APP_BASE_URL = 'https://chapchapapp.vercel.app'
const CONTACT_EMAIL_PLACEHOLDER = 'CONTACT_EMAIL_NOT_CONFIGURED'

/**
 * Canonical web origin used for user-facing links and share URLs. Set
 * EXPO_PUBLIC_APP_BASE_URL when deploying the app under a different domain.
 */
export const APP_BASE_URL = normalizeAppBaseUrl(
  process.env.EXPO_PUBLIC_APP_BASE_URL,
)

/**
 * Public contact address shown in the draft legal pages and support screen.
 * Until the school configures EXPO_PUBLIC_CONTACT_EMAIL, the app displays an
 * explicit placeholder rather than inventing contact details.
 */
const configuredContactEmail = process.env.EXPO_PUBLIC_CONTACT_EMAIL?.trim()
export const CONTACT_EMAIL = configuredContactEmail || CONTACT_EMAIL_PLACEHOLDER
export const CONTACT_EMAIL_IS_PLACEHOLDER = isPlaceholderContactEmail(
  configuredContactEmail,
)

/** Build an absolute link to an app route using the configured base URL. */
export function getAppUrl(path = '/') {
  // Keep caller input on this origin, even if it accidentally contains a URL.
  const route = `/${path.replace(/^\/+/, '')}`
  return new URL(route, `${APP_BASE_URL}/`).toString()
}

/**
 * Resolve the deployment origin safely. A bad/empty client setting falls back
 * to the known default instead of producing malformed share links.
 */
export function normalizeAppBaseUrl(value?: string): string {
  if (!value?.trim()) return DEFAULT_APP_BASE_URL
  try {
    const parsed = new URL(value.trim())
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return DEFAULT_APP_BASE_URL
    }
    if (parsed.username || parsed.password) return DEFAULT_APP_BASE_URL
    return parsed.origin
  } catch {
    return DEFAULT_APP_BASE_URL
  }
}

/** Treat common example/config strings as unconfigured contact placeholders. */
export function isPlaceholderContactEmail(value?: string): boolean {
  return (
    !value?.trim() ||
    /(?:placeholder|replace|example\.(?:com|net|org))/i.test(value)
  )
}

/**
 * The semver version of the app, as defined in `package.json.`
 *
 * N.B. The fallback is needed for Render.com deployments
 */
export const RELEASE_VERSION: string =
  process.env.EXPO_PUBLIC_RELEASE_VERSION || packageJson.version

/**
 * The env the app is running in e.g. development, testflight, production, e2e
 */
export const ENV: string = process.env.EXPO_PUBLIC_ENV as
  'production' | 'testflight' | 'development' | 'e2e' | (string & {})

/**
 * Indicates whether the app is running in TestFlight
 */
export const IS_TESTFLIGHT = ENV === 'testflight'

/**
 * Indicates whether the app is `__DEV__`
 */
export const IS_DEV = __DEV__

/**
 * Indicates whether the app is running in a test environment
 */
export const IS_E2E = ENV === 'e2e'

/**
 * Indicates whether the app is `__DEV__` or TestFlight
 */
export const IS_INTERNAL = IS_DEV || IS_TESTFLIGHT

/**
 * The commit hash that the current bundle was made from. The user can
 * see the commit hash in the app's settings along with the other version info.
 * Useful for debugging/reporting.
 */
export const BUNDLE_IDENTIFIER: string =
  process.env.EXPO_PUBLIC_BUNDLE_IDENTIFIER || 'dev'

/**
 * This will always be in the format of YYMMDDHH, so that it always increases
 * for each build. This should only be used for analytics reporting and shouldn't
 * be used to identify a specific bundle.
 */
export const BUNDLE_DATE: number =
  process.env.EXPO_PUBLIC_BUNDLE_DATE === undefined
    ? 0
    : Number(process.env.EXPO_PUBLIC_BUNDLE_DATE)

/**
 * The log level for the app.
 */
export const LOG_LEVEL = (process.env.EXPO_PUBLIC_LOG_LEVEL || 'info') as
  'debug' | 'info' | 'warn' | 'error'

/**
 * Enable debug logs for specific logger instances
 */
export const LOG_DEBUG: string = process.env.EXPO_PUBLIC_LOG_DEBUG || ''

/**
 * The DID of the Bluesky appview to proxy to
 */
export const CHAPCHAP_PROXY_DID: DidString =
  process.env.EXPO_PUBLIC_CHAPCHAP_PROXY_DID || 'did:web:chapchap.app'

/**
 * Metrics API host
 */
export const METRICS_API_HOST: string =
  process.env.EXPO_PUBLIC_METRICS_API_HOST ||
  `${process.env.EXPO_PUBLIC_SUPABASE_URL ?? ''}/functions/v1/metrics`

/**
 * Growthbook API host
 */
export const GROWTHBOOK_API_HOST: string =
  process.env.EXPO_PUBLIC_GROWTHBOOK_API_HOST || `${METRICS_API_HOST}/gb`

/**
 * Growthbook client key
 */
export const GROWTHBOOK_CLIENT_KEY: string =
  process.env.EXPO_PUBLIC_GROWTHBOOK_CLIENT_KEY || 'sdk-7gkUkGy9wguUjyFe'

/**
 * Sentry DSN for telemetry
 */
export const SENTRY_DSN: string | undefined = process.env.EXPO_PUBLIC_SENTRY_DSN

/**
 * Sentry release name. Sentry only compares releases by version when they're
 * named `package@version` - a bare version gets ordered by when its release
 * record was created, which makes "resolved in release" regress on events
 * from older builds. The package matches the native SDK's default release
 * name. Source map uploads must use the same name, see `SENTRY_RELEASE` in
 * the CI workflows, `Dockerfile` and `scripts/post-web-build.js`.
 */
export const SENTRY_RELEASE = `ochenjoshua.company.chapchap@${RELEASE_VERSION}`

/**
 * Bitdrift API key. If undefined, Bitdrift should be disabled.
 */
export const BITDRIFT_API_KEY: string | undefined =
  process.env.EXPO_PUBLIC_BITDRIFT_API_KEY

/**
 * GCP project ID which is required for native device attestation. On web, this
 * should be unset and evaluate to 0.
 */
export const GCP_PROJECT_ID: number =
  process.env.EXPO_PUBLIC_GCP_PROJECT_ID === undefined
    ? 0
    : Number(process.env.EXPO_PUBLIC_GCP_PROJECT_ID)

/**
 * URLs for the app config web worker. Can be a
 * locally running server, see `env.example` for more.
 */
export const GEOLOCATION_DEV_URL = process.env.GEOLOCATION_DEV_URL
export const GEOLOCATION_PROD_URL = `${process.env.EXPO_PUBLIC_SUPABASE_URL ?? ''}/functions/v1/geolocation`
export const GEOLOCATION_URL = IS_DEV
  ? (GEOLOCATION_DEV_URL ?? GEOLOCATION_PROD_URL)
  : GEOLOCATION_PROD_URL

/**
 * URLs for the live-event config web worker. Can be a
 * locally running server, see `env.example` for more.
 */
export const LIVE_EVENTS_DEV_URL = process.env.LIVE_EVENTS_DEV_URL
export const LIVE_EVENTS_PROD_URL = `${process.env.EXPO_PUBLIC_SUPABASE_URL ?? ''}/functions/v1/live-events`
export const LIVE_EVENTS_URL = IS_DEV
  ? (LIVE_EVENTS_DEV_URL ?? LIVE_EVENTS_PROD_URL)
  : LIVE_EVENTS_PROD_URL

/**
 * URLs for the app-config web worker. Can be a
 * locally running server, see `env.example` for more.
 */
export const APP_CONFIG_DEV_URL = process.env.APP_CONFIG_DEV_URL
export const APP_CONFIG_PROD_URL = `${process.env.EXPO_PUBLIC_SUPABASE_URL ?? ''}/functions/v1/app-config`
export const APP_CONFIG_URL = IS_DEV
  ? (APP_CONFIG_DEV_URL ?? APP_CONFIG_PROD_URL)
  : APP_CONFIG_PROD_URL

/**
 * Safe default for deployed builds: when `true` (the default), all deferred
 * / Growthbook-gated features and direct messages are hidden or empty by
 * default, so a deployed PWA ships with DMs OFF and no half-baked surfaces.
 * Set `EXPO_PUBLIC_CHAPCHAP_DEFERRED_FEATURES_OFF=false` to opt into the
 * full feature set. Wiring this flag into the Messages tab navigation is
 * intentionally deferred until the change can be typechecked and tested
 * against a real build (see deployment notes).
 */
export const CHAPCHAP_DEFERRED_FEATURES_OFF: boolean =
  process.env.EXPO_PUBLIC_CHAPCHAP_DEFERRED_FEATURES_OFF !== 'false'
