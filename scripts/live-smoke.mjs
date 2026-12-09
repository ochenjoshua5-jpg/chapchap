// Live smoke test: drives the deployed site in a real browser at phone size and
// writes a markdown report of what a visitor actually sees.
//
// The agent sandbox cannot reach the deployment, so this runs from a GitHub
// runner (see .github/workflows/live-smoke.yml) and posts the report as a
// comment, which *is* reachable from the sandbox.
import {chromium} from 'playwright'
import {appendFileSync, mkdirSync} from 'node:fs'

const SITE = process.env.SITE || 'https://chapchapapp.vercel.app'
const OUT = process.env.REPORT || '/tmp/live-report.md'
const SHOTS = process.env.SHOTS || '/tmp/live-shots'

mkdirSync(SHOTS, {recursive: true})

const lines = []
const log = (...parts) => lines.push(...parts)
const clip = (s, n = 1200) =>
  (s || '')
    .replace(/\n{2,}/g, '\n')
    .trim()
    .slice(0, n) || '(empty)'

const consoleErrors = []
const pageErrors = []
const failedRequests = []

const browser = await chromium.launch()
const context = await browser.newContext({
  viewport: {width: 390, height: 844},
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
})
const page = await context.newPage()
page.on('console', m => {
  if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300))
})
page.on('pageerror', e => pageErrors.push(String(e).slice(0, 300)))
page.on('requestfailed', r =>
  failedRequests.push(
    `${r.method()} ${r.url().slice(0, 160)} — ${r.failure()?.errorText}`,
  ),
)

const snapshot = async label => {
  const text = await page
    .evaluate(() => document.body.innerText)
    .catch(() => '')
  await page
    .screenshot({path: `${SHOTS}/${label}.png`, fullPage: true})
    .catch(() => {})
  return clip(text)
}

const buttons = async () =>
  (
    await page
      .locator('button, [role="button"]')
      .allInnerTexts()
      .catch(() => [])
  )
    .map(s => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 25)

const tap = async re => {
  const loc = page.getByText(re, {exact: false}).first()
  await loc.click({timeout: 8000})
  return true
}

log('## Live smoke: what a visitor actually sees')
log('')
log(`site \`${SITE}\` · ${new Date().toISOString()}`)
log('')

try {
  const resp = await page.goto(SITE, {
    waitUntil: 'domcontentloaded',
    timeout: 45000,
  })
  log(
    `**Step 1 — load**: HTTP ${resp?.status()}, title \`${await page.title()}\``,
  )
  await page.waitForTimeout(6000) // let React mount and the first-run sheet settle
  log('')
  log('```text')
  log(await snapshot('01-landing'))
  log('```')
  log('')
  log('buttons: ' + JSON.stringify(await buttons()))
} catch (e) {
  log(`**Step 1 — load FAILED**: ${String(e).slice(0, 400)}`)
}

try {
  log('')
  log('**Step 2 — Explore with school code**')
  await tap(/Explore with school code/i)
  await page.waitForTimeout(3000)
  log('')
  log('```text')
  log(await snapshot('02-guest-form'))
  log('```')
  log('')
  log('buttons: ' + JSON.stringify(await buttons()))
  const inputs = await page
    .locator('input, textarea')
    .evaluateAll(els =>
      els.map(e => ({
        placeholder: e.getAttribute('placeholder'),
        type: e.getAttribute('type'),
        label: e.getAttribute('aria-label'),
      })),
    )
    .catch(() => [])
  log('')
  log('inputs: ' + JSON.stringify(inputs))
} catch (e) {
  log(`_no guest entry reachable: ${String(e).slice(0, 200)}_`)
}

try {
  log('')
  log('**Step 3 — pick Naalya SS Bweyogerere and submit an invalid code**')
  // The school picker is a list on web; click the row if it is on screen.
  await page
    .getByText(/Bweyogerere/i)
    .first()
    .click({timeout: 6000})
    .catch(() => {})
  await page.waitForTimeout(1500)
  const codeInput = page.locator('input').last()
  await codeInput.fill('not-a-real-code').catch(() => {})
  await page.waitForTimeout(500)
  await page
    .getByText(/^Continue$|^Enter$|^Explore$|^Next$/i)
    .first()
    .click({timeout: 6000})
    .catch(() => page.keyboard.press('Enter').catch(() => {}))
  await page.waitForTimeout(6000)
  log('')
  log('```text')
  log(await snapshot('03-after-submit'))
  log('```')
} catch (e) {
  log(`_step 3 failed: ${String(e).slice(0, 200)}_`)
}

const section = (title, items) => {
  log('')
  log(`### ${title} (${items.length})`)
  log('')
  if (items.length === 0) {
    log('_none_')
    return
  }
  log('```text')
  items.slice(0, 15).forEach(i => log(String(i).slice(0, 300)))
  log('```')
}

section('Console errors', consoleErrors)
section('Uncaught page errors', pageErrors)
section('Failed requests', failedRequests)

log('')
log('### Supabase traffic seen')
log('')
const supa = []
page.on('request', () => {})
log(
  '```text\n' +
    ([...new Set([...failedRequests])]
      .filter(r => r.includes('supabase'))
      .join('\n') || 'no failed supabase requests recorded') +
    '\n```',
)

await browser.close()
appendFileSync(OUT, lines.join('\n') + '\n')
console.log(lines.join('\n'))
