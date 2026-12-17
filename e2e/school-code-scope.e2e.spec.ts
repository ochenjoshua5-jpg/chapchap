/** School-specific guest access-code E2E fixtures. */
import {test, expect, type Page} from '@playwright/test'

const SHOTS = 'e2e-results/screenshots'
const t = (id: string) => `[data-testid="${id}"]`
const REJECTED =
  'That school access code was not accepted. Check it and try again.'
const BANNER =
  'Exploring as a guest. Create an account to post, like, reply and follow.'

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

async function enterCode(page: Page, school: string, code: string) {
  await page.locator(t('chapchapGuestChooseSchoolButton')).click()
  await page.locator(`[data-testid="schoolButton_${school}"]`).click()
  await page.locator(t('doneBtn')).click()
  await page.locator(t('chapchapGuestAccessCodeInput')).fill(code)
  await page.locator(t('chapchapGuestContinueButton')).click()
}

test.describe('school access-code scope', () => {
  test('the selected school accepts its own fixture code', async ({page}) => {
    await openGuestForm(page)
    await enterCode(page, 'Naalya SS', '  CODE123  ')
    await expect(page.getByText(BANNER, {exact: false})).toBeVisible({
      timeout: 30_000,
    })
    await expect(page.locator(t('chapchapGuestContinueButton'))).toHaveCount(0)
    await page.screenshot({path: `${SHOTS}/school-code-a.png`})
  })

  test('a school code is refused at a different selected school', async ({
    page,
  }) => {
    await openGuestForm(page)
    await enterCode(page, 'Naalya SS Bweyogerere', 'code123')
    await expect(page.getByText(REJECTED, {exact: true})).toBeVisible()
    await expect(page.locator(t('chapchapGuestContinueButton'))).toBeVisible()
  })

  test('the second school accepts only its own fixture code', async ({
    page,
  }) => {
    await openGuestForm(page)
    await enterCode(page, 'Naalya SS Bweyogerere', ' BWEY123 ')
    await expect(page.getByText(BANNER, {exact: false})).toBeVisible({
      timeout: 30_000,
    })
  })
})
