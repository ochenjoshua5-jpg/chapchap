/**
 * Guest (read-only) browsing E2E proof.
 *
 * A guest is an anonymous Supabase user granted read access to one school
 * network by `chapchap_guest_redeem` (migration 009). These steps need a
 * project with anonymous sign-ins enabled and one school whose access code is
 * known, so they only run when both are supplied:
 *
 *   E2E_GUEST_SCHOOL='Naalya SS' E2E_GUEST_CODE=... PW_BASE_URL=http://host:port \
 *     npx playwright test --config e2e/playwright.config.ts
 *
 * Steps:
 *   1. submitting the form with no code asks for one and leaves the app on the
 *      form;
 *   2. a wrong code is rejected with the exact wording and leaves the app on
 *      the form;
 *   3. a locked-out session (migration 010) is told to wait, with the guessed
 *      code refused before it is even looked at;
 *   4. a valid code — typed with stray spaces and the wrong case, because codes
 *      are normalised before they are sent — enters the shell, the feed renders
 *      read-only, and a reload resumes the stored guest session instead of
 *      creating a new anonymous user.
 */
import {test, expect, type Page} from '@playwright/test'

const SCHOOL = process.env.E2E_GUEST_SCHOOL
const CODE = process.env.E2E_GUEST_CODE
const SHOTS = 'e2e-results/screenshots'
/** The guest's own profile link; the handle is fixed for every guest. */
const GUEST_PROFILE = 'a[href="/profile/Guest"]'
const t = (id: string) => `[data-testid="${id}"]`

test.describe('guest browsing', () => {
  test.skip(
    !SCHOOL || !CODE,
    'E2E_GUEST_SCHOOL and E2E_GUEST_CODE are required for the guest flow',
  )

  async function openGuestForm(page: Page) {
    /*
     * The welcome sheet is the first thing a signed-out visitor sees and now
     * carries its own guest entry. It only appears until it is dismissed, so
     * fall back to the login form's "Browse as a guest" button.
     */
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

  async function chooseSchool(page: Page) {
    await page.locator(t('chapchapGuestChooseSchoolButton')).click()
    await page.locator(`[data-testid="schoolButton_${SCHOOL}"]`).click()
    await page.locator(t('doneBtn')).click()
  }

  test('an empty access code asks for one', async ({page}) => {
    await openGuestForm(page)
    await chooseSchool(page)
    await page.locator(t('chapchapGuestContinueButton')).click()

    await expect(
      page.getByText('Enter your school access code.', {exact: true}),
    ).toBeVisible()
    await expect(page.locator(t('chapchapGuestContinueButton'))).toBeVisible()
  })

  test('a wrong access code is refused in plain words', async ({page}) => {
    await openGuestForm(page)
    await chooseSchool(page)
    await page.locator(t('chapchapGuestAccessCodeInput')).fill('not-the-code')
    await page.locator(t('chapchapGuestContinueButton')).click()

    await expect(
      page.getByText(
        'That school access code was not accepted. Check it and try again.',
        {exact: true},
      ),
    ).toBeVisible()
    // Still on the guest form, not in the app shell.
    await expect(page.locator(t('chapchapGuestContinueButton'))).toBeVisible()
    await page.screenshot({path: `${SHOTS}/guest-wrong-code.png`})
  })

  test('a locked-out guest is told to wait, not that the code is wrong', async ({
    page,
  }) => {
    await openGuestForm(page)
    await chooseSchool(page)
    // The stub backend answers this code with migration 010's lockout error.
    await page
      .locator(t('chapchapGuestAccessCodeInput'))
      .fill('locked-out-code')
    await page.locator(t('chapchapGuestContinueButton')).click()

    await expect(
      page.getByText('Too many attempts. Wait 15 minutes, then try again.', {
        exact: true,
      }),
    ).toBeVisible()
    await expect(page.locator(t('chapchapGuestContinueButton'))).toBeVisible()
    await page.screenshot({path: `${SHOTS}/guest-locked-out.png`})
  })

  test('a valid code enters the read-only shell and survives a reload', async ({
    page,
  }) => {
    const requests: string[] = []
    page.on('request', r => requests.push(r.url()))

    await openGuestForm(page)
    await chooseSchool(page)
    // Case and surrounding spaces must not matter: the app normalises the code
    // into `normalizeAccessCode` before it reaches the server.
    await page
      .locator(t('chapchapGuestAccessCodeInput'))
      .fill(`  ${CODE!.toUpperCase()}  `)
    await expect(page.locator(t('chapchapGuestAccessCodeInput'))).toHaveValue(
      `  ${CODE!.toUpperCase()}  `,
    )
    await page.locator(t('chapchapGuestContinueButton')).click()

    // In the shell: the profile link only exists with an active session.
    await expect(page.locator(GUEST_PROFILE).first()).toBeVisible({
      timeout: 60_000,
    })
    await expect(page.locator(t('chapchapGuestContinueButton'))).toHaveCount(0)

    // Read-only: neither the page FAB nor the desktop compose button is offered.
    await expect(page.locator(t('composeFAB'))).toHaveCount(0)
    await expect(
      page.getByRole('button', {name: /compose new post/i}),
    ).toHaveCount(0)
    await page.screenshot({path: `${SHOTS}/guest-home.png`})

    // Reload must resume the stored guest, not mint a second anonymous user.
    requests.length = 0
    await page.reload()
    await expect(page.locator(GUEST_PROFILE).first()).toBeVisible({
      timeout: 60_000,
    })
    expect(
      requests.filter(url => url.includes('/auth/v1/signup')),
      'a reload created a new anonymous user instead of reusing the session',
    ).toEqual([])

    // The profile route shows the guest screen rather than an error.
    await page.locator(GUEST_PROFILE).first().click()
    await expect(page.locator(t('guestProfileScreen'))).toBeVisible({
      timeout: 60_000,
    })
    await expect(
      page.locator(t('guestProfileCreateAccountButton')),
    ).toBeVisible()
    await page.screenshot({path: `${SHOTS}/guest-profile.png`})
  })
})
