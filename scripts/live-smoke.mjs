// Live matrix: does the deployed site accept the universal access code?
//
// Runs from a GitHub runner (see .github/workflows/live-smoke.yml) because the
// agent sandbox cannot reach the deployment, and writes a markdown report that
// the workflow posts as a comment.
//
// For each case it opens a fresh browser context (so each attempt is a new
// anonymous session and the five-guess lockout never interferes), walks the
// guest entry, picks the school, types the code and reports what appears:
// the read-only banner (accepted) or the rejection wording (refused).
import {chromium} from 'playwright'
import {appendFileSync, mkdirSync} from 'node:fs'

const SITE = process.env.SITE || 'https://chapchapapp.vercel.app'
const OUT = process.env.REPORT || '/tmp/live-report.md'
const SHOTS = process.env.SHOTS || '/tmp/live-shots'

mkdirSync(SHOTS, {recursive: true})

const BANNER = 'Exploring as a guest'
const REJECTED = 'That school access code was not accepted'
const LOCKED = 'Too many attempts'
const TRIAL_ONLY = 'The trial code works for browsing'

const CASES = [
  {code: '123abc', school: 'Naalya SS Namugongo', expect: 'accepted'},
  {code: '123ABC', school: 'Naalya SS Bweyogerere', expect: 'accepted'},
  {code: ' 123abc ', school: 'Naalya SS Lugazi', expect: 'accepted'},
  {
    code: 'definitely-not-the-code',
    school: 'Naalya SS Namugongo',
    expect: 'refused',
  },
]

const t = id => `[data-testid="${id}"]`
const lines = []
const log = (...parts) => lines.push(...parts)

const browser = await chromium.launch()

async function runCase(testCase, index) {
  const context = await browser.newContext({
    viewport: {width: 390, height: 844},
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  })
  const page = await context.newPage()
  const consoleErrors = []
  const failedRequests = []
  page.on('console', m => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200))
  })
  page.on('pageerror', e =>
    consoleErrors.push(`pageerror: ${String(e).slice(0, 200)}`),
  )
  page.on('requestfailed', r =>
    failedRequests.push(
      `${r.method()} ${r.url().slice(0, 120)} ${r.failure()?.errorText}`,
    ),
  )

  const slug = `${index + 1}-${testCase.code.trim().replace(/[^a-z0-9]/gi, '') || 'code'}`
  let verdict = 'unknown'
  let detail = ''
  let typed = ''

  try {
    await page.goto(SITE, {waitUntil: 'domcontentloaded', timeout: 60000})
    await page.waitForTimeout(5000)

    // Welcome sheet first; otherwise the sign-in dialog's browse link.
    const sheetGuest = page.locator(t('welcomeModalGuestButton'))
    if (await sheetGuest.isVisible({timeout: 8000}).catch(() => false)) {
      await sheetGuest.click()
    } else {
      const signIn = page.getByRole('button', {name: /^sign in$/i}).first()
      if (await signIn.isVisible({timeout: 5000}).catch(() => false)) {
        await signIn.click()
      }
      await page
        .locator(t('chapchapBrowseAsGuestButton'))
        .click({timeout: 10000})
    }
    await page
      .locator(t('chapchapGuestContinueButton'))
      .waitFor({timeout: 15000})

    await page.locator(t('chapchapGuestChooseSchoolButton')).click()
    await page
      .locator(`[data-testid="schoolButton_${testCase.school}"]`)
      .click({timeout: 10000})
    await page.locator(t('doneBtn')).click()
    // The picker re-renders the form, so wait for it to settle and then make
    // sure the value actually landed before submitting: a fill that races the
    // re-render submits an empty field, which the app answers with
    // "Enter your school access code."
    const input = page.locator(t('chapchapGuestAccessCodeInput'))
    await input.waitFor({timeout: 15000})
    await page.waitForTimeout(800)
    await input.click()
    await input.fill('')
    await input.pressSequentially(testCase.code, {delay: 40})
    if ((await input.inputValue()) !== testCase.code) {
      await input.fill(testCase.code)
    }
    typed = await input.inputValue()
    await page.locator(t('chapchapGuestContinueButton')).click()

    // Wait for one of the four outcomes.
    const deadline = Date.now() + 60000
    while (Date.now() < deadline) {
      const body = await page.evaluate(() => document.body.innerText)
      // "Accepted" is the app shell: the read-only banner where that variant
      // renders, or simply being inside the feed with the guest form gone.
      const inShell =
        body.includes(BANNER) ||
        body.includes('Your following feed is empty') ||
        body.includes('Find accounts to follow') ||
        body.includes('My Campus') ||
        (body.includes('Following') && body.includes('Discover'))
      const formGone =
        (await page.locator(t('chapchapGuestContinueButton')).count()) === 0
      if (inShell && formGone) {
        verdict = 'accepted'
        detail = body.includes(BANNER) ? 'banner' : 'app shell'
        break
      }
      if (body.includes(LOCKED)) {
        verdict = 'locked'
        detail = body.match(new RegExp(`${LOCKED}[^\\n]*`))?.[0] || ''
        break
      }
      if (body.includes(REJECTED)) {
        verdict = 'refused'
        break
      }
      if (body.includes(TRIAL_ONLY)) {
        verdict = 'trial-only'
        break
      }
      await page.waitForTimeout(1500)
    }
    if (verdict === 'unknown') {
      // Say what was on screen instead of leaving the table guessing.
      const body = await page.evaluate(() => document.body.innerText)
      detail = `text: ${body.replace(/\s+/g, ' ').slice(-400)}`
    }
    await page
      .screenshot({path: `${SHOTS}/${slug}.png`, fullPage: true})
      .catch(() => {})
  } catch (error) {
    verdict = 'error'
    detail = String(error).slice(0, 300)
    await page
      .screenshot({path: `${SHOTS}/${slug}-error.png`, fullPage: true})
      .catch(() => {})
  }

  const ok = verdict === testCase.expect
  log(
    `| \`${testCase.code}\` | ${testCase.school} | ${testCase.expect} | **${verdict}** | ${ok ? 'PASS' : 'FAIL'} |`,
  )
  if (typed !== testCase.code) {
    log(`  - field held ${JSON.stringify(typed)} before submit`)
  }
  if (detail) log(`  - detail: ${detail}`)
  if (consoleErrors.length)
    log(`  - console: ${consoleErrors.slice(0, 3).join(' / ')}`)
  if (failedRequests.length)
    log(`  - failed: ${failedRequests.slice(0, 3).join(' / ')}`)

  await context.close()
  return ok
}

log('## Universal access code — live matrix')
log('')
log(`site \`${SITE}\` · ${new Date().toISOString()}`)
log('')
log('| code typed | school | expected | observed | result |')
log('| --- | --- | --- | --- | --- |')

let passed = 0
for (let i = 0; i < CASES.length; i++) {
  if (await runCase(CASES[i], i)) passed++
}

log('')
log(`**${passed}/${CASES.length} cases behaved as specified.**`)

await browser.close()
appendFileSync(OUT, lines.join('\n') + '\n')
console.log(lines.join('\n'))
