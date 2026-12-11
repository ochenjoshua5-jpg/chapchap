import {AgeAssuranceAccess} from '#/ageAssurance/types'
import {
  ANDROID_API_LEVEL,
  IOS_MAJOR_VERSION,
  IS_ANDROID,
  IS_E2E,
  IS_IOS,
  IS_WEB,
} from '#/env'
import {app} from '#/lexicons'

/**
 * Age Assurance is not a ChapChap service. Keep it enabled only for the
 * upstream E2E fixtures, which exercise Bluesky's flow without production
 * accounts or requests.
 */
export const AGE_ASSURANCE_ENABLED = IS_E2E

/** A schema-valid config for a school app with no regional age rules. */
export const NO_RESTRICTIONS_AGE_ASSURANCE_CONFIG: app.bsky.ageassurance.defs.Config =
  {
    $type: 'app.bsky.ageassurance.defs#config',
    regions: [],
  }

/**
 * Minimum age required to access the app at all.
 */
export const MIN_ACCESS_AGE = 13

/**
 * The identifier for the current platform, matching the `knownValues` of the
 * `platforms` property on `app.bsky.ageassurance.defs#configRegion`. Used to
 * filter out region configs that don't apply to this platform.
 */
export const AGE_ASSURANCE_PLATFORM: 'web' | 'ios' | 'android' = IS_WEB
  ? 'web'
  : IS_IOS
    ? 'ios'
    : 'android'

/**
 * Whether the current device can provide the native on-device age signals we
 * use for age assurance (via `expo-age-range`). We gate on OS version because
 * the underlying platform APIs are only available on:
 *
 * - iOS 26.0+ (Declared Age Range API)
 *   https://developer.apple.com/documentation/declaredagerange/
 * - Android 6.0 / API level 23+ (Play Age Signals API)
 *   https://developer.android.com/google/play/age-signals/use-age-signals-api
 *
 * On unsupported platforms/versions (including web) this is `false`, so we skip
 * the device flow and fall back to KWS.
 */
export const DEVICE_SIGNALS_SUPPORTED: boolean =
  (IS_IOS && IOS_MAJOR_VERSION >= 26) || (IS_ANDROID && ANDROID_API_LEVEL >= 23)

export const FALLBACK_REGION_CONFIG: app.bsky.ageassurance.defs.ConfigRegion = {
  countryCode: '*',
  minAccessAge: 0,
  rules: [
    app.bsky.ageassurance.defs.configRegionRuleDefault.build({
      access: AgeAssuranceAccess.Full,
    }),
  ],
}
