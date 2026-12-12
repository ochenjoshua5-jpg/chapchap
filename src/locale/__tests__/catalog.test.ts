import {messages} from '#/locale/locales/en/messages'

/**
 * The welcome screen ships in production builds that strip the source text from
 * Lingui macros and read the catalog by id alone, so a missing id renders as
 * `GnO0OF` instead of English. Keep these ids present in the compiled English
 * catalog, which `pnpm intl:prepare` regenerates before every native build.
 *
 * Covered in context by `src/view/com/auth/NativeSplashScreen.test.tsx`.
 */
const NATIVE_SPLASH_SCREEN_IDS = {
  GnO0OF: 'Connect • Share • Belong',
  'E+khbl': 'Your school community in one <0>app</0>',
  '1kAP1G': 'Your school, all in one place.',
  C7et5B:
    'By continuing, you agree to our <0>Terms</0> and <1>Privacy Policy</1>.',
}

test('compiled English catalog carries the welcome screen copy', () => {
  const missing = Object.entries(NATIVE_SPLASH_SCREEN_IDS).filter(
    ([id]) => messages[id] === undefined,
  )

  expect(missing).toEqual([])
})
