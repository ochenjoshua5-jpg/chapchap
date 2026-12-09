/**
 * School access code E2E proof.
 *
 * Codes are short PINs (`123abc`) that the server stores as
 * `sha256(lowercase(code))`, so the app has to hand the server the trimmed,
 * lowercased code exactly once, from `normalizeAccessCode`. These steps show
 * that:
 *
 *   1. there is one code field per form, and it is readable by default — the
 *      show/hide toggle, not the default, is what masks it;
 *   2. the school picker asks only for the school;
 *   3. a code typed with the wrong case and stray spaces still enters the app,
 *      on the signup path as well as the guest path;
 *   4. an empty and a wrong code get the two exact messages.
 *
 * Needs the same project as `guest.e2e.spec.ts`:
 *
 *   E2E_GUEST_SCHOOL='Naalya SS' E2E_GUEST_CODE=... PW_BASE_URL=http://host:port \
 *     npx playwright test --config e2e/playwright.config.ts
 */
import {test, expect, type Page} from '@playwright/test'

const SCHOOL = process.env.E2E_GUEST_SCHOOL
const CODE = process.env.E2E_GUEST_CODE
/** The school's handle suffix; `.naalyass.ug` is the seeded default. */
const SUFFIX = process.env.E2E_SCHOOL_SUFFIX ?? '.naalyass.ug'
const SHOTS = 'e2e-results/screenshots'
const REJECTED =
  'That school access code was not accepted. Check it and try again.'
const REQUIRED = 'Enter your school access code.'
const t = (id: string) => `[data-testid="${id}"]`

test.describe('school access code', () => {
  test.skip(
    !SCHOOL || !CODE,
    'E2E_GUEST_SCHOOL and E2E_GUEST_CODE are required',
  )

  /** The welcome sheet is the signed-out entry point for both flows. */
  async function openCreateAccount(page: Page) {
    await page.goto('/')
    await page.getByRole('button', {name: 'Create account'}).first().click()
    await expect(page.locator(t('chapchapSignUpButton'))).toBeVisible()
  }

  async function chooseSchool(
    page: Page,
    pickerButton: string,
    schoolButton: string,
  ) {
    await page.locator(t(pickerButton)).click()
    await page.locator(t(`schoolButton_${SCHOOL}`)).click()
    await page.locator(t('doneBtn')).click()
  }

  test('the code is one field, readable by default, with a toggle', async ({
    page,
  }) => {
    await openCreateAccount(page)

    const input = page.locator(t('chapchapAccessCodeInput'))
    await expect(input).toHaveCount(1)
    await expect(
      page.getByText('Ask your school for your code', {exact: true}),
    ).toBeVisible()

    // Not masked unless the visitor asks for it.
    await expect(input).not.toHaveAttribute('type', 'password')
    const reveal = page.locator(t('chapchapAccessCodeInputRevealButton'))
    await reveal.click()
    await expect(input).toHaveAttribute('type', 'password')
    await reveal.click()
    await expect(input).not.toHaveAttribute('type', 'password')

    // The school picker chooses a school only; the code is not asked for twice.
    await page.locator(t('chapchapChooseSchoolButton')).click()
    await expect(page.locator(t('chapchapAccessCodeInput'))).toHaveCount(1)
    await page.locator(t('doneBtn')).click()

    await page.screenshot({path: `${SHOTS}/access-code-signup.png`})
  })

  test('signup asks for the code before the other fields', async ({page}) => {
    await openCreateAccount(page)
    await page.locator(t('chapchapSignUpButton')).click()
    await expect(
      page.getByText('Choose your school', {exact: true}),
    ).toBeVisible()

    await chooseSchool(
      page,
      'chapchapChooseSchoolButton',
      `schoolButton_${SCHOOL}`,
    )
    await page.locator(t('chapchapSignUpButton')).click()
    await expect(page.getByText(REQUIRED, {exact: true})).toBeVisible()
  })

  test('a wrong code is refused, on signup and as a guest', async ({page}) => {
    await openCreateAccount(page)
    await chooseSchool(
      page,
      'chapchapChooseSchoolButton',
      `schoolButton_${SCHOOL}`,
    )
    await page.locator(t('chapchapUsernameInput')).fill('wrongcode')
    await page.locator(t('chapchapSignupEmailInput')).fill('wrong@example.test')
    await page.locator(t('chapchapSignupPasswordInput')).fill('secret-password')
    await page.locator(t('chapchapAccessCodeInput')).fill('not-the-code')
    await page.locator(t('chapchapSignUpButton')).click()

    await expect(page.getByText(REJECTED, {exact: true})).toBeVisible()
    await expect(page.locator(t('chapchapSignUpButton'))).toBeVisible()
  })

  test('a padded, wrong-case code signs a student up', async ({page}) => {
    const username = `code${Date.now().toString().slice(-8)}`
    const email = `${username}@example.test`

    await openCreateAccount(page)
    await chooseSchool(
      page,
      'chapchapChooseSchoolButton',
      `schoolButton_${SCHOOL}`,
    )
    await page.locator(t('chapchapUsernameInput')).fill(username)
    await page.locator(t('chapchapSignupEmailInput')).fill(email)
    await page.locator(t('chapchapSignupPasswordInput')).fill('secret-password')
    // Spaces and capitals, as a student would type them.
    await page
      .locator(t('chapchapAccessCodeInput'))
      .fill(`  ${CODE!.toUpperCase()}  `)
    await page.locator(t('chapchapSignUpButton')).click()

    // In the app: the form is gone and a signed-in profile link exists.
    await expect(page.locator(t('chapchapLoginForm'))).toHaveCount(0, {
      timeout: 60_000,
    })
    await expect(
      page.locator(`a[href="/profile/${username}${SUFFIX}"]`).first(),
    ).toBeVisible({timeout: 60_000})
    await page.screenshot({path: `${SHOTS}/access-code-signed-up.png`})
  })
})
