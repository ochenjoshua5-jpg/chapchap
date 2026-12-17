import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'

import {CHAPCHAP_DEFERRED_FEATURES_OFF} from '#/env'
import {
  CHAPCHAP_CORE_ONLY,
  isChapchapSurfaceEnabled,
  type ChapchapSurface,
} from './chapchap-surfaces'

/**
 * The deferred-surface gate has two halves, and each one fails silently on its
 * own:
 *
 *   1. the flag. `CHAPCHAP_DEFERRED_FEATURES_OFF` is read as
 *      `env !== 'false'`, so it is on unless a build profile explicitly turns it
 *      off. A profile that set it to `false` would bring every unfinished
 *      surface back, and nothing else in the suite would notice.
 *   2. the render sites. A missing gate looks like a normal button in review and
 *      only shows up as an empty screen when a user taps it, so it is checked
 *      mechanically by `scripts/check-chapchap-surface-gates.mjs`.
 */
describe('deferred surfaces', () => {
  it('is on by default, with no build profile turning it off', () => {
    expect(CHAPCHAP_DEFERRED_FEATURES_OFF).toBe(true)
    expect(CHAPCHAP_CORE_ONLY).toBe(true)
  })

  it('is pinned to true in every shippable EAS profile', () => {
    /*
     * `eas.json` is the only place a build can change this flag, and `extends`
     * merges `env` down the chain, so a profile that inherits has to be resolved
     * through its parent before it can be judged.
     */
    const eas = JSON.parse(
      readFileSync(resolve(__dirname, '../../eas.json'), 'utf8'),
    ) as {
      build: Record<string, {extends?: string; env?: Record<string, string>}>
    }

    const resolveFlag = (name: string): string | undefined => {
      const seen = new Set<string>()
      let current: string | undefined = name
      const chain: string[] = []
      while (current && !seen.has(current)) {
        seen.add(current)
        chain.unshift(current)
        current = eas.build[current]?.extends
      }
      // Later entries win, which is what `extends` does.
      let value: string | undefined
      for (const profile of chain) {
        const env = eas.build[profile]?.env ?? {}
        if (env.EXPO_PUBLIC_CHAPCHAP_DEFERRED_FEATURES_OFF !== undefined) {
          value = env.EXPO_PUBLIC_CHAPCHAP_DEFERRED_FEATURES_OFF
        }
      }
      return value
    }

    for (const name of Object.keys(eas.build)) {
      if (name === 'base') continue
      expect({
        profile: name,
        flag: resolveFlag(name) ?? 'unset (defaults to true)',
      }).toEqual({
        profile: name,
        flag: expect.not.stringMatching(/^false$/i),
      })
    }
  })

  it('hides every unfinished surface while the flag is on', () => {
    const deferred: ChapchapSurface[] = [
      'messages',
      'feeds',
      'lists',
      'starterPacks',
      'verification',
      'video',
      'gif',
      'live',
      'trending',
      'bookmarks',
      'drafts',
      'atmosphere',
      'replySettings',
      'followingFeedPreferences',
      'followingFeedQuotePosts',
      'followingFeedMerge',
      'postSearch',
      'muteActions',
      'profileExtras',
    ]
    for (const surface of deferred) {
      expect(isChapchapSurfaceEnabled(surface)).toBe(false)
    }
  })

  it('has no entry point rendered without its gate', () => {
    // Runs the same check `pnpm lint` runs, so a screen that adds a deferred
    // control fails here with the file and line named.
    const script = resolve(
      __dirname,
      '../../scripts/check-chapchap-surface-gates.mjs',
    )
    expect(() =>
      execFileSync(process.execPath, [script], {stdio: 'pipe'}),
    ).not.toThrow()
  })
})
