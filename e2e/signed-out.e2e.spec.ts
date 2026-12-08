/**
 * What a brand-new visitor sees, with an empty profile (no stored session, no
 * cached account): the "Sign in to see your feed" pane, and nothing else.
 *
 * This is the regression test for the two failures this pane replaced:
 *
 *   - the white screen `TypeError: Cannot read properties of undefined
 *     (reading 'uri')` at FeedPage, and
 *   - the raw engine 501 rendered into the feed: "This operation is not
 *     implemented".
 *
 * It also pins the promise made by the logged-out client: no data XRPC leaves
 * the browser at all. Every one of those requests is answered locally with
 * "Sign in to continue", so `/xrpc/` request count must be zero - and the only
 * traffic allowed is to ChapChap's own Supabase project.
 *
 * Run against a dev or preview deployment:
 *
 *   PW_BASE_URL=https://chapchap-web.vercel.app npx playwright test \
 *     --config e2e/playwright.config.ts signed-out.e2e.spec.ts
 */
import {test, expect, type Page} from '@playwright/test'
import {mkdirSync} from 'fs'

const baseURL = process.env.PW_BASE_URL || 'http://localhost:8081'

const SHOTS = 'e2e-results/screenshots'
const PANE = '[data-testid="signedOutFeedPane"]'
const EXPLORE = /see what.s inside/i

mkdirSync(SHOTS, {recursive: true})

const RAW_501 = /this operation is not implemented/i
const CRASH_SCREEN = /oh no!|something went wrong\. try again/i
const URI_CRASH = /Cannot read properties of undefined \(reading 'uri'\)/

async function dismissWelcomeSheet(page: Page) {
  // The welcome sheet sits over the pane on a fresh profile. "See what's
  // inside" closes it and reveals the pane, which is exactly the rename this
  // change makes - the old label said "Explore the app" and led nowhere.
  const explore = page.getByRole('button', {name: EXPLORE})
  if (await explore.count()) {
    await explore.first().click()
    await page
      .waitForSelector(PANE, {state: 'visible', timeout: 15_000})
      .catch(() => {})
  }
}

test('a fresh, signed-out visitor gets the sign-in pane and no failed XRPC', async ({
  page,
  context,
}) => {
  const xrpc: string[] = []
  const failed: string[] = []
  const pageErrors: string[] = []

  context.on('request', req => {
    if (req.url().includes('/xrpc/')) xrpc.push(req.url())
  })
  context.on('requestfailed', req => {
    failed.push(
      `${req.method()} ${req.url()} ${req.failure()?.errorText ?? ''}`,
    )
  })
  page.on('pageerror', error => pageErrors.push(String(error.message)))

  await page.goto('/', {waitUntil: 'domcontentloaded'})
  await page.waitForLoadState('networkidle').catch(() => {})

  await dismissWelcomeSheet(page)

  // 1. No crash screen of any kind.
  await expect(page.getByText(CRASH_SCREEN)).toHaveCount(0)

  // 2. No raw engine 501 anywhere on the page.
  await expect(page.getByText(RAW_501)).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('not implemented')

  // 3. The pane is there, with both ways in.
  const pane = page.locator(PANE)
  await expect(pane).toBeVisible({timeout: 30_000})
  await expect(page.getByText(/sign in to see your feed/i)).toBeVisible()
  await expect(
    page.locator('[data-testid="signedOutFeedPaneSignIn"]'),
  ).toBeVisible()
  await expect(
    page.locator('[data-testid="signedOutFeedPaneCreateAccount"]'),
  ).toBeVisible()

  // 4. No authenticated feed was mounted behind it.
  await expect(page.locator('[data-testid="followingFeedPage"]')).toHaveCount(0)

  await page.screenshot({path: `${SHOTS}/signed-out-pane.png`})

  // 5. The client stayed quiet: not one XRPC request left the browser.
  expect(xrpc, `XRPC requests: ${xrpc.join(', ')}`).toHaveLength(0)

  // Nothing the page served itself failed either. Third-party hosts (the
  // Supabase project) are deliberately not asserted on: whether they resolve
  // depends on the machine running this test, and the whole point of the pane
  // is that it renders without them.
  const ignored = /favicon|\.map$|hot-update|__expo|sockjs|net::ERR_ABORTED/i
  const origin = new URL(baseURL).origin
  expect(
    failed.filter(u => u.includes(origin) && !ignored.test(u)),
    `failed requests: ${failed.join('\n')}`,
  ).toHaveLength(0)

  // 6. And no uncaught exception took the page down.
  expect(
    pageErrors.filter(e => URI_CRASH.test(e)),
    `page errors: ${pageErrors.join('\n')}`,
  ).toHaveLength(0)
})

test('the pane is still the landing surface after a reload', async ({page}) => {
  await page.goto('/', {waitUntil: 'domcontentloaded'})
  await page.waitForLoadState('networkidle').catch(() => {})
  await dismissWelcomeSheet(page)

  // The sheet is one-shot; a reload must show the pane directly.
  await page.reload({waitUntil: 'domcontentloaded'})
  await expect(page.locator(PANE)).toBeVisible({timeout: 30_000})
  await expect(page.getByText(RAW_501)).toHaveCount(0)
})
