import {test, expect} from '@playwright/test'

/**
 * Run this against the static production bundle served locally by the smoke
 * script or against a Vercel preview. It intentionally does not patch fetch:
 * the browser's real requests and runtime errors remain observable.
 */
test('production web bundle has no uncaught page errors', async ({page}) => {
  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  const responses: Array<{url: string; status: number}> = []

  page.on('console', message => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', error => pageErrors.push(error.stack || error.message))
  page.on('response', response => {
    responses.push({url: response.url(), status: response.status()})
  })

  await page.goto('/', {waitUntil: 'domcontentloaded'})
  await page.waitForLoadState('networkidle').catch(() => {})
  await expect(page.locator('body')).toBeVisible()

  await test.info().attach('production-browser-observations.json', {
    body: JSON.stringify({consoleErrors, pageErrors, responses}, null, 2),
    contentType: 'application/json',
  })

  expect(pageErrors, `uncaught page errors:\n${pageErrors.join('\n')}`).toEqual(
    [],
  )
})
