/**
 * The universal access code, end to end.
 *
 * `123abc` must open every school — typed as-is, in capitals, and with stray
 * spaces — while a wrong code is still refused, and the free-trial/browse entry
 * must accept it too. The stub (`fixtures/supabase-stub.cjs`) implements
 * migration 012's rule exactly: one code, accepted at any school, compared after
 * trimming and case-folding.
 *
 * Database-level proof of the same rules (three schools, a fourth added later,
 * enrollment, the guess limit, the recorded reasons) lives in
 * `supabase/tests/008_universal_access_code.test.mjs`.
 */
import {test, expect, type Page} from '@playwright/test'

const SHOTS = 'e2e-results/screenshots'
const t = (id: string) => `[data-testid="${id}"]`
const UNIVERSAL = '123abc'
const REJECTED =
  'That school access code was not accepted. Check it and try again.'
const BANNER =
  'Exploring as a guest. Create an account to post, like, reply and follow.'

/** Open the read-only entry point: welcome sheet first, else the form link. */
async function openGuestForm(page: Page) {
  await page.goto('/')
  const sheetGuest = page.locator(t('welcomeModalGuestButton'))
  if (await sheetGuest.isVisible({timeout: 10_000}).catch(() => false)) {
    await sheetGuest.click()
  } else {
    await page
      .getByRole('dialog')
      .getByRole('button', {name: /sign in/i})
      .first()
      .click()
    await page.locator(t('chapchapBrowseAsGuestButton')).click()
  }
  await expect(page.locator(t('chapchapGuestContinueButton'))).toBeVisible()
}

/** Pick one of the schools the stub lists, then type a code and submit. */
async function enterCode(page: Page, school: string, code: string) {
  await page.locator(t('chapchapGuestChooseSchoolButton')).click()
  await page.locator(`[data-testid="schoolButton_${school}"]`).click()
  await page.locator(t('doneBtn')).click()
  await page.locator(t('chapchapGuestAccessCodeInput')).fill(code)
  await page.locator(t('chapchapGuestContinueButton')).click()
}

test.describe('universal access code', () => {
  for (const [label, school, code] of [
    ['as typed', 'Naalya SS', UNIVERSAL],
    ['in capitals', 'Naalya SS Bweyogerere', '123ABC'],
    ['with surrounding spaces', 'Naalya SS Lugazi', ' 123abc '],
  ] as const) {
    test(`123abc opens ${school} when typed ${label}`, async ({page}) => {
      await openGuestForm(page)
      await enterCode(page, school, code)

      // In the app shell: the read-only banner names the trial, and the guest
      // form is gone.
      await expect(page.getByText(BANNER, {exact: false})).toBeVisible({
        timeout: 30_000,
      })
      await expect(page.locator(t('chapchapGuestContinueButton'))).toHaveCount(
        0,
      )
      await page.screenshot({
        path: `${SHOTS}/universal-${school.replace(/\s+/g, '-')}.png`,
      })
    })
  }

  test('a wrong code is still refused, in plain words', async ({page}) => {
    await openGuestForm(page)
    await enterCode(page, 'Naalya SS', 'definitely-not-the-code')

    await expect(page.getByText(REJECTED, {exact: true})).toBeVisible()
    await expect(page.locator(t('chapchapGuestContinueButton'))).toBeVisible()
  })

  test('the free-trial / browse entry accepts 123abc', async ({page}) => {
    // The browse path is the same read-only entry, reached from the sign-in
    // dialog rather than the welcome sheet.
    await page.goto('/')
    const dialog = page.getByRole('dialog')
    if (await dialog.isVisible({timeout: 8_000}).catch(() => false)) {
      await dialog
        .getByRole('button', {name: /sign in/i})
        .first()
        .click()
    } else {
      await page
        .getByRole('button', {name: /^sign in$/i})
        .first()
        .click()
    }
    await page.locator(t('chapchapBrowseAsGuestButton')).click()
    await expect(page.locator(t('chapchapGuestContinueButton'))).toBeVisible()
    await enterCode(page, 'Naalya SS Bweyogerere', '123ABC')
    await expect(page.getByText(BANNER, {exact: false})).toBeVisible({
      timeout: 30_000,
    })
    await page.screenshot({path: `${SHOTS}/universal-browse-entry.png`})
  })
})
