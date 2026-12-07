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

const env = {
  ...process.env,
  EXPO_PUBLIC_ENV: process.env.EXPO_PUBLIC_ENV || 'production',
  EXPO_PUBLIC_RELEASE_VERSION:
    process.env.EXPO_PUBLIC_RELEASE_VERSION || packageJson.version,
  EXPO_PUBLIC_BUNDLE_IDENTIFIER:
    process.env.EXPO_PUBLIC_BUNDLE_IDENTIFIER ||
    process.env.VERCEL_GIT_COMMIT_SHA ||
    'local',
  EXPO_PUBLIC_BUNDLE_DATE:
    process.env.EXPO_PUBLIC_BUNDLE_DATE || formatBundleDate(),
  NODE_OPTIONS:
    process.env.NODE_OPTIONS || '--max-old-space-size=8192',
}

const build = spawnSync(
  'corepack',
  ['pnpm@12.16.1', 'build-web'],
  {cwd: projectRoot, env, stdio: 'inherit'},
)

if (build.error) {
  throw build.error
}
if (build.status !== 0) {
  process.exit(build.status ?? 1)
}

/*
 * The app's Expo config sets baseUrl to /static for the bskyweb deployment.
 * Mirror the generated files there inside dist so Vercel can serve the same
 * URLs from its static output directory.
 */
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
