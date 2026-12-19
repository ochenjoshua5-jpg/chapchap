import {defineConfig} from '@playwright/test'

export default defineConfig({
  testDir: '.',
  // chapchap.e2e.spec.ts needs the seeded admin accounts; signed-out.e2e.spec.ts
  // runs against any deployment, with an empty browser profile; guest.e2e.spec.ts
  // skips itself unless E2E_GUEST_SCHOOL and E2E_GUEST_CODE are set.
  testMatch:
    /(chapchap|signed-out|guest|school-code-scope|production-bundle-smoke)\.e2e\.spec\.ts/,
  timeout: 180_000,
  workers: 1, // steps share state: run in order
  fullyParallel: false,
  reporter: [['list'], ['json', {outputFile: '../e2e-results/results.json'}]],
  use: {
    baseURL: process.env.PW_BASE_URL || 'http://localhost:8081',
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? {
          launchOptions: {
            executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
            args: ['--no-sandbox', '--disable-dev-shm-usage'],
          },
        }
      : {}),
    viewport: {width: 1280, height: 900},
    screenshot: 'off', // the spec takes its own named screenshots
    trace: 'retain-on-failure',
  },
  outputDir: '../e2e-results/artifacts',
})
