/**
 * First-run account E2E proof (matrix rows 4 and 5).
 *
 * Row 4 — a student creates an account:
 *   1. the handle is the username plus the school's suffix, shown while typing
 *      and again in the account menu afterwards;
 *   2. a successful signup lands in the app, not back on the form;
 *   3. an email that already has an account is refused in plain words;
 *   4. a password shorter than the form's minimum never leaves the device.
 *
 * Row 5 — the same student comes back:
 *   5. signing out and signing in with email and password works from the first
 *      screen, and the session survives a reload.
 *
 * Needs the same project as `guest.e2e.spec.ts` (a school with a known access
 * code). The signed-in student defaults to the stub backend's seeded account:
 *
 *   E2E_GUEST_SCHOOL='Naalya SS' E2E_GUEST_CODE=... PW_BASE_URL=http://host:port \
 *   [E2E_STUDENT_EMAIL=... E2E_STUDENT_PASSWORD=...] \
 *     npx playwright test --config e2e/playwright.config.ts
 */
import {test, expect, type Page} from '@playwright/test'

const SCHOOL = process.env.E2E_GUEST_SCHOOL
const CODE = process.env.E2E_GUEST_CODE
/** A school's suffix is public (`@amina.<suffix>`), so it can be asserted. */
const SUFFIX = process.env.E2E_SCHOOL_SUFFIX
const STUDENT_EMAIL = process.env.E2E_STUDENT_EMAIL ?? 'student@example.test'
const STUDENT_PASSWORD = process.env.E2E_STUDENT_PASSWORD ?? 'secret123'
const SHOTS = 'e2e-results/screenshots'
const NEUTRAL_REJECTION =
  'That school access code was not accepted. Check it and try again.'
const DUPLICATE_EMAIL =
  'An account with this email already exists. Try signing in.'
const SHORT_PASSWORD = 'Your password must be at least 8 characters long.'
const t = (id: string) => `[data-testid="${id}"]`

test.describe('first-run account', () => {
  // The matrix these steps come from is a 390px phone browser.
  test.use({viewport: {width: 390, height: 844}})

  test.skip(
    !SCHOOL || !CODE,
    'E2E_GUEST_SCHOOL and E2E_GUEST_CODE are required',
  )

  async function openSignup(page: Page) {
    await page.goto('/')
    const welcome = page.locator(t('welcomeModalCreateAccountButton'))
    if (await welcome.isVisible({timeout: 10_000}).catch(() => false)) {
      await welcome.click()
    } else {
      await page.getByRole('button', {name: 'Create account'}).first().click()
    }
    await expect(page.locator(t('chapchapSignUpButton'))).toBeVisible()
  }

  async function chooseSchool(page: Page) {
    await page.locator(t('chapchapChooseSchoolButton')).click()
    await page.locator(t(`schoolButton_${SCHOOL}`)).click()
    await page.locator(t('doneBtn')).click()
  }

  async function fillSignup(
    page: Page,
    fields: {username: string; email: string; password: string},
  ) {
    await page.locator(t('chapchapUsernameInput')).fill(fields.username)
    await page.locator(t('chapchapSignupEmailInput')).fill(fields.email)
    await page.locator(t('chapchapSignupPasswordInput')).fill(fields.password)
    await chooseSchool(page)
    await page.locator(t('chapchapAccessCodeInput')).fill(CODE!)
  }

  test('a new student gets a school handle and lands in the app', async ({
    page,
  }) => {
    const username = `amina${Date.now().toString().slice(-7)}`
    const email = `${username}@example.test`

    await openSignup(page)
    await fillSignup(page, {username, email, password: 'secret123'})

    // The handle is shown before submitting, so a student can see where they
    // will land before they commit.
    await expect(
      page.getByText(new RegExp(`Your handle will be @${username}\\.`)),
    ).toBeVisible()

    await page.locator(t('chapchapSignUpButton')).click()

    // In the app, not on the form: the feed tabs are the shell's own chrome and
    // the signup button is gone.
    await expect(
      page.getByText('Following', {exact: true}).first(),
    ).toBeVisible({timeout: 60_000})
    await expect(page.locator(t('chapchapSignUpButton'))).toHaveCount(0)

    // The account menu repeats the handle, built from the school's suffix.
    await page.getByLabel('Open drawer menu').first().click()
    const handle = page.getByText(`@${username}.`, {exact: false}).first()
    await expect(handle).toBeVisible()
    const handleText = (await handle.textContent()) ?? ''
    expect(handleText).toMatch(new RegExp(`^@${username}\\.[a-z0-9.-]+$`))
    if (SUFFIX) {
      expect(handleText, 'the handle must end with the school suffix').toBe(
        `@${username}${SUFFIX}`,
      )
    }
    await page.screenshot({path: `${SHOTS}/signup-handle.png`})
  })

  test('an existing email is refused in plain words', async ({page}) => {
    const username = `zawadi${Date.now().toString().slice(-7)}`

    await openSignup(page)
    await fillSignup(page, {
      username,
      email: STUDENT_EMAIL,
      password: 'secret123',
    })
    await page.locator(t('chapchapSignUpButton')).click()

    await expect(page.getByText(DUPLICATE_EMAIL, {exact: true})).toBeVisible({
      timeout: 60_000,
    })
    // Still on the form, so the student can correct the address.
    await expect(page.locator(t('chapchapSignUpButton'))).toBeVisible()
    await page.screenshot({path: `${SHOTS}/signup-duplicate-email.png`})
  })

  test('a short password never leaves the device', async ({page}) => {
    const requests: string[] = []
    page.on('request', r => {
      if (r.url().includes('/auth/v1/signup')) requests.push(r.url())
    })

    await openSignup(page)
    await fillSignup(page, {
      username: `baraka${Date.now().toString().slice(-7)}`,
      email: `baraka${Date.now().toString().slice(-7)}@example.test`,
      password: 'abc12',
    })
    await page.locator(t('chapchapSignUpButton')).click()

    await expect(page.getByText(SHORT_PASSWORD, {exact: true})).toBeVisible()
    await expect(page.locator(t('chapchapSignUpButton'))).toBeVisible()
    // The form refused it, so nothing was created.
    expect(requests, 'a too-short password reached the auth server').toEqual([])
  })

  test('signing out and back in survives a reload', async ({page}) => {
    /**
     * Reach the email/password form. The welcome sheet is the usual way in, but
     * it is shown once per browser profile, so a tester can meet the plain
     * logged-out screen instead: try the sheet, then its own sign-in button,
     * then the page-level one.
     */
    async function openSignIn() {
      await page.goto('/')
      const waysIn = [
        page.locator(t('welcomeModalSignInButton')),
        page.locator(t('signedOutFeedPaneSignIn')),
        page.getByRole('dialog').getByRole('button', {name: /^sign in$/i}),
      ]
      for (const way of waysIn) {
        if (
          await way
            .first()
            .isVisible({timeout: 8_000})
            .catch(() => false)
        ) {
          await way.first().click()
          break
        }
      }
    }

    async function signIn() {
      await openSignIn()
      /*
       * After a sign-out the app offers the accounts it remembers before it
       * offers a blank form, so take the "Other account" row when it is there.
       */
      const otherAccount = page.getByText('Other account', {exact: true})
      if (await otherAccount.isVisible({timeout: 4_000}).catch(() => false)) {
        await otherAccount.click()
      }
      await expect(page.locator(t('chapchapSignInButton'))).toBeVisible({
        timeout: 30_000,
      })
      await page.locator(t('chapchapEmailInput')).fill(STUDENT_EMAIL)
      await page.locator(t('chapchapPasswordInput')).fill(STUDENT_PASSWORD)
      await page.locator(t('chapchapSignInButton')).click()
      await expect(page.locator(t('chapchapSignInButton'))).toHaveCount(0, {
        timeout: 60_000,
      })
    }

    await signIn()
    await page.reload()
    // Signed in after a reload: the sign-in form is not what comes back.
    await expect(page.locator(t('chapchapSignInButton'))).toHaveCount(0, {
      timeout: 60_000,
    })
    await expect(page.locator(t('composeFAB')).first()).toBeVisible()

    // Sign out from Settings, the way a student would.
    await page.goto('/settings')
    const signOut = page.getByRole('button', {name: 'Sign out'}).last()
    await signOut.scrollIntoViewIfNeeded()
    await signOut.click()
    await page
      .getByRole('dialog')
      .getByRole('button', {name: 'Sign out'})
      .click()
    /*
     * Back at the front door. The welcome sheet itself is shown once per browser
     * profile, so the proof that the sign-out took is the next step: the
     * email/password form has to be reachable again, and `signIn` asserts it is.
     */
    await expect(page.locator(t('chapchapSignInButton'))).toHaveCount(0)

    await signIn()
    await page.reload()
    await expect(page.locator(t('chapchapSignInButton'))).toHaveCount(0, {
      timeout: 60_000,
    })
    await page.screenshot({path: `${SHOTS}/signed-in-after-reload.png`})
  })
})
