const fs = require('node:fs')
const path = require('node:path')
const {spawnSync} = require('node:child_process')

const projectRoot = path.join(__dirname, '..')
const distDir = path.join(projectRoot, 'dist')
const packageJson = require(path.join(projectRoot, 'package.json'))

function formatBundleDate(date = new Date()) {
  const year = String(date.getUTCFullYear()).slice(-2)
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  const hour = String(date.getUTCHours()).padStart(2, '0')
  return `${year}${month}${day}${hour}`
}

/**
 * Environment shared by every static web deployment (Vercel, Netlify, …).
 *
 * `EXPO_PUBLIC_*` values are inlined into the bundle at build time. Without the
 * Supabase pair the app cannot build its initial session bundle, so it throws
 * during the first render and never clears the web splash screen.
 */
function buildEnv() {
  return {
    ...process.env,
    EXPO_PUBLIC_ENV: process.env.EXPO_PUBLIC_ENV || 'production',
    EXPO_PUBLIC_RELEASE_VERSION:
      process.env.EXPO_PUBLIC_RELEASE_VERSION || packageJson.version,
    EXPO_PUBLIC_BUNDLE_IDENTIFIER:
      process.env.EXPO_PUBLIC_BUNDLE_IDENTIFIER ||
      process.env.VERCEL_GIT_COMMIT_SHA ||
      process.env.COMMIT_REF ||
      'local',
    EXPO_PUBLIC_BUNDLE_DATE:
      process.env.EXPO_PUBLIC_BUNDLE_DATE || formatBundleDate(),
    NODE_OPTIONS: process.env.NODE_OPTIONS || '--max-old-space-size=8192',
  }
}

/**
 * Build the Expo web export and lay it out so `dist/` can be served as-is.
 *
 * `expo export` emits JavaScript and assets under `dist/_expo` and
 * `dist/assets`, but `app.config.js` sets `experiments.baseUrl: '/static'`, so
 * `dist/index.html` requests them from `/static/...`. Mirror those two folders
 * into `dist/static` (the root files used by the HTML shell stay put).
 *
 * @param {{command?: string, commandArgs?: string[]}} [options]
 *   Package manager invocation used to run the `build-web` script.
 */
function buildWebStatic(options = {}) {
  const {command = 'pnpm', commandArgs = []} = options

  const build = spawnSync(command, [...commandArgs, 'build-web'], {
    cwd: projectRoot,
    env: buildEnv(),
    stdio: 'inherit',
  })

  if (build.error) {
    throw build.error
  }
  if (build.status !== 0) {
    process.exit(build.status ?? 1)
  }

  for (const directory of ['_expo', 'assets']) {
    const source = path.join(distDir, directory)
    if (!fs.existsSync(source)) {
      throw new Error(`Expected Expo web output at ${source}`)
    }

    const destination = path.join(distDir, 'static', directory)
    fs.mkdirSync(path.dirname(destination), {recursive: true})
    fs.cpSync(source, destination, {recursive: true})
    console.log(`Copied ${source} to ${destination}`)
  }
}

module.exports = {buildWebStatic, buildEnv}
