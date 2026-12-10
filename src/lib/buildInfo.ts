import {APP_VERSION} from '#/env'
import {BUNDLE_DATE, BUNDLE_IDENTIFIER, ENV} from '#/env/common'

/**
 * Which channel this bundle was built for. Set by the EAS profile (or by CI),
 * so an installed app can say what it is without a server round-trip.
 *
 * Falls back to `EXPO_PUBLIC_ENV`, and then to `development`, so a bundle built
 * before this flag existed still reports something sensible.
 */
export const BUILD_CHANNEL: string =
  process.env.EXPO_PUBLIC_BUILD_CHANNEL ||
  (ENV === 'production' ? 'production' : ENV || 'development')

/**
 * Store builds are the only ones that hide the diagnostic stamp. Preview APKs,
 * dev clients and e2e builds all show it: they are the builds someone installs
 * by hand to check what they are looking at.
 */
export const IS_PRODUCTION_BUILD = BUILD_CHANNEL === 'production'

/**
 * The commit the bundle was built from, as CI recorded it. `dev` means nobody
 * stamped the build (`EXPO_PUBLIC_BUNDLE_IDENTIFIER` unset).
 */
export const BUILD_COMMIT: string = BUNDLE_IDENTIFIER

/** First seven characters, the same length `git log --oneline` prints. */
export function shortCommit(commit: string): string {
  if (!commit || commit === 'dev') return 'dev'
  return commit.slice(0, 7)
}

export const BUILD_COMMIT_SHORT: string = shortCommit(BUILD_COMMIT)

/**
 * `EXPO_PUBLIC_BUNDLE_DATE` is `YYMMDDHH` in UTC, chosen so builds sort as
 * numbers. Turn it back into something a human can compare with a commit date.
 * Returns `null` when the build was not stamped, or the value is not 8 digits.
 */
export function formatBuildDate(value: number): string | null {
  if (!Number.isFinite(value) || value <= 0) return null
  const digits = String(Math.trunc(value))
  if (digits.length !== 8) return null

  const year = `20${digits.slice(0, 2)}`
  const month = digits.slice(2, 4)
  const day = digits.slice(4, 6)
  const hour = digits.slice(6, 8)
  if (Number(month) < 1 || Number(month) > 12) return null
  if (Number(day) < 1 || Number(day) > 31) return null
  if (Number(hour) > 23) return null

  return `${year}-${month}-${day} ${hour}:00 UTC`
}

/** Human-readable build date, or `null` when the build carries no stamp. */
export const BUILD_DATE_LABEL: string | null = formatBuildDate(BUNDLE_DATE)

/**
 * One line that identifies the running bundle: version, commit, build date.
 * This is what Settings > About and the login footer show.
 */
export function buildStamp(
  version: string,
  commit: string,
  date: string | null,
): string {
  return [version, commit, date ?? 'unstamped build'].join(' · ')
}

export const BUILD_STAMP: string = buildStamp(
  `v${APP_VERSION}`,
  BUILD_COMMIT_SHORT,
  BUILD_DATE_LABEL,
)
