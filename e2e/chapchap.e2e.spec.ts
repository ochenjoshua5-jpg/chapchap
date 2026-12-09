/**
 * ChapChap web E2E proof, steps (a)-(l).
 * Run against a configured ChapChap Supabase development project only.
 * Credentials come from env vars; nothing secret is stored in this file.
 *
 *   E2E_ADMIN1_USER=admin1.naalyass.ug  E2E_ADMIN1_PASS=...
 *   E2E_ADMIN2_USER=admin2.naalyass.ug  E2E_ADMIN2_PASS=...
 *   PW_BASE_URL=http://localhost:8081
 *
 * Selectors use the app's own testID props (rendered as data-testid on web).
 * The school-picker step (3C) is app-specific: adjust SCHOOL_PICKER below if
 * your picker uses different IDs.
 */
import {test, expect, type Page, type BrowserContext} from '@playwright/test'
import {mkdirSync, writeFileSync} from 'fs'

const A1 = {u: process.env.E2E_ADMIN1_USER!, p: process.env.E2E_ADMIN1_PASS!}
const A2 = {u: process.env.E2E_ADMIN2_USER!, p: process.env.E2E_ADMIN2_PASS!}
const SHOTS = 'e2e-results/screenshots'
const LEAK = /bsky|bluesky|atproto/i
const stamp = Date.now()
const POST_TEXT = `ChapChap e2e post ${stamp}`
const REPLY_TEXT = `ChapChap e2e reply ${stamp}`

mkdirSync(SHOTS, {recursive: true})
const results: {step: string; status: string; note?: string}[] = []
const t = (id: string) => `[data-testid="${id}"]`

// ---- network leak tracking: every request URL is recorded ----
const seen: string[] = []
function trackNetwork(ctx: BrowserContext) {
  ctx.on('request', r => seen.push(r.url()))
}
function assertNoLeaks(step: string) {
  const leaks = seen.filter(u => LEAK.test(u))
  if (leaks.length) {
    throw new Error(
      `[${step}] requests to Bluesky hosts: ${[...new Set(leaks)].join(', ')}`,
    )
  }
}

async function shot(page: Page, name: string) {
  await page.screenshot({path: `${SHOTS}/${name}.png`, fullPage: false})
}

async function step(name: string, page: Page, fn: () => Promise<void>) {
  try {
    await fn()
    await shot(page, `${name}-pass`)
    assertNoLeaks(name)
    results.push({step: name, status: 'PASS'})
  } catch (e: any) {
    await shot(page, `${name}-FAIL`).catch(() => {})
    results.push({
      step: name,
      status: 'FAIL',
      note: String(e.message).slice(0, 400),
    })
    throw e // stop at first unfixable failure
  }
}

async function login(page: Page, user: {u: string; p: string}) {
  await page.goto('/')
  // logged-out landing -> Sign in
  const signIn = page
    .locator(`${t('signInButton')}, ${t('signinOrCreateAccount')}`)
    .first()
  await signIn.click()
  // SCHOOL_PICKER: if the school picker is shown first, pick the Naalya network.
  const picker = page
    .locator(`${t('selectServiceButton')}, ${t('bskyServiceSelectBtn')}`)
    .first()
  if (await picker.isVisible().catch(() => false)) {
    // leave default school network selected; uncomment to choose explicitly
    // await picker.click()
  }
  await page.locator(t('loginUsernameInput')).fill(user.u)
  await page.locator(t('loginPasswordInput')).fill(user.p)
  await page.keyboard.press('Enter')
  const next = page.locator(t('loginNextButton'))
  if (await next.isVisible().catch(() => false)) await next.click()
  await expect(page.locator(t('homeScreen')).first()).toBeVisible({
    timeout: 30_000,
  })
}

test.describe.serial('ChapChap MVP proof (a)-(l)', () => {
  let ctx1: BrowserContext, ctx2: BrowserContext
  let p1: Page, p2: Page

  test.beforeAll(async ({browser}) => {
    for (const v of [A1.u, A1.p, A2.u, A2.p]) {
      if (!v)
        throw new Error('Set E2E_ADMIN1_USER/PASS and E2E_ADMIN2_USER/PASS')
    }
    ctx1 = await browser.newContext()
    ctx2 = await browser.newContext()
    trackNetwork(ctx1)
    trackNetwork(ctx2)
    p1 = await ctx1.newPage()
    p2 = await ctx2.newPage()
  })

  test.afterAll(async () => {
    writeFileSync('e2e-results/table.json', JSON.stringify(results, null, 2))
    const md = [
      '| Step | Result | Note |',
      '|---|---|---|',
      ...results.map(r => `| ${r.step} | ${r.status} | ${r.note ?? ''} |`),
    ]
    writeFileSync('e2e-results/table.md', md.join('\n'))
    await ctx1.close()
    await ctx2.close()
  })

  test('a: sign-in screen loads, no Bluesky traffic', async () => {
    await step('a-signin-loads', p1, async () => {
      await p1.goto('/')
      await expect(
        p1
          .locator(`${t('signInButton')}, ${t('signinOrCreateAccount')}`)
          .first(),
      ).toBeVisible({timeout: 30_000})
    })
  })

  test('b: log in as admin1', async () => {
    await step('b-login', p1, async () => {
      await login(p1, A1)
    })
  })

  test('c: home shows sample posts', async () => {
    await step('c-home-sample-posts', p1, async () => {
      await expect(p1.locator(t('postText')).first()).toBeVisible({
        timeout: 30_000,
      })
      expect(await p1.locator(t('postText')).count()).toBeGreaterThan(3)
    })
  })

  test('d: reload keeps the session', async () => {
    await step('d-reload-persists', p1, async () => {
      await p1.reload()
      await expect(p1.locator(t('homeScreen')).first()).toBeVisible({
        timeout: 30_000,
      })
      await expect(p1.locator(t('composeFAB'))).toBeVisible()
    })
  })

  test('e: post text', async () => {
    await step('e-post-text', p1, async () => {
      await p1.locator(t('composeFAB')).click()
      await p1.locator(t('composerTextInput')).fill(POST_TEXT)
      await p1.locator(t('composerPublishBtn')).click()
      await expect(p1.getByText(POST_TEXT).first()).toBeVisible({
        timeout: 20_000,
      })
    })
  })

  test('f: like / unlike', async () => {
    await step('f-like-unlike', p1, async () => {
      const row = p1.locator(t('postText')).filter({hasText: POST_TEXT}).first()
      await expect(row).toBeVisible()
      const like = p1.locator(t('likeBtn')).first()
      await like.click()
      await expect(p1.locator(t('likeCount')).first()).toContainText('1')
      await like.click() // unlike
    })
  })

  test('g: repost', async () => {
    await step('g-repost', p1, async () => {
      await p1.locator(t('repostBtn')).first().click()
      await p1.locator(t('repostDropdownRepostBtn')).click()
      await expect(p1.locator(t('repostCount')).first()).toContainText('1')
    })
  })

  test('h: reply', async () => {
    await step('h-reply', p1, async () => {
      await p1.locator(t('replyBtn')).first().click()
      await p1.locator(t('composerTextInput')).fill(REPLY_TEXT)
      await p1.locator(t('composerPublishBtn')).click()
      await expect(p1.getByText(REPLY_TEXT).first()).toBeVisible({
        timeout: 20_000,
      })
    })
  })

  test('i: follow / unfollow admin2', async () => {
    await step('i-follow-unfollow', p1, async () => {
      await p1.goto(`/profile/${A2.u}`)
      const follow = p1.locator(t('followBtn')).first()
      await expect(follow).toBeVisible({timeout: 20_000})
      await follow.click()
      await expect(follow).not.toHaveText(/^Follow$/i, {timeout: 10_000})
      await follow.click() // unfollow
    })
  })

  test('j: delete own post', async () => {
    await step('j-delete-own-post', p1, async () => {
      await p1.goto('/')
      await expect(p1.getByText(POST_TEXT).first()).toBeVisible({
        timeout: 20_000,
      })
      await p1.locator(t('postDropdownBtn')).first().click()
      await p1.locator(t('postDropdownDeleteBtn')).click()
      await p1.locator(t('confirmBtn')).click()
      await expect(p1.getByText(POST_TEXT)).toHaveCount(0, {timeout: 20_000})
    })
  })

  test('k: post an image', async () => {
    await step('k-post-image', p1, async () => {
      // 1x1 PNG
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      )
      await p1.locator(t('composeFAB')).click()
      await p1
        .locator(t('composerTextInput'))
        .fill(`ChapChap e2e image ${stamp}`)
      const [chooser] = await Promise.all([
        p1.waitForEvent('filechooser'),
        p1.locator(t('openMediaBtn')).click(),
      ])
      await chooser.setFiles({
        name: 'e2e.png',
        mimeType: 'image/png',
        buffer: png,
      })
      await expect(
        p1
          .locator(`${t('selectedPhotosView')}, ${t('selectedPhotoImage')}`)
          .first(),
      ).toBeVisible({timeout: 15_000})
      await p1.locator(t('composerPublishBtn')).click()
      await expect(
        p1.getByText(`ChapChap e2e image ${stamp}`).first(),
      ).toBeVisible({timeout: 30_000})
    })
  })

  test('l: second account (same network) sees admin1 post', async () => {
    await step('l-second-account-visibility', p2, async () => {
      await login(p2, A2)
      await p2.reload()
      await expect(
        p2.getByText(`ChapChap e2e image ${stamp}`).first(),
      ).toBeVisible({timeout: 30_000})
    })
  })
})
