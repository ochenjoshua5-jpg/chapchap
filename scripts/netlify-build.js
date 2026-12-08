const path = require('node:path')
const {spawnSync} = require('node:child_process')

const required = ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY']
const missing = required.filter(name => {
  const value = process.env[name]?.trim()
  return !value || /YOUR_|PLACEHOLDER/i.test(value)
})

if (missing.length) {
  console.error(
    `Netlify build cannot continue: configure ${missing.join(', ')} in ` +
      'Site configuration > Environment variables. Use the ChapChap Supabase ' +
      'project URL and its public anon/publishable key; never use a service-role key.',
  )
  process.exit(1)
}

function isServiceRoleKey(key) {
  if (/^sb_secret_/i.test(key)) return true
  const payload = key.split('.')[1]
  if (!payload) return false
  try {
    return (
      JSON.parse(Buffer.from(payload, 'base64url').toString()).role ===
      'service_role'
    )
  } catch {
    return false
  }
}

if (isServiceRoleKey(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY)) {
  console.error(
    'Netlify build cannot continue: EXPO_PUBLIC_SUPABASE_ANON_KEY appears to be a ' +
      'Supabase secret/service-role key. Replace it with the public anon/publishable key.',
  )
  process.exit(1)
}

try {
  const supabaseUrl = new URL(process.env.EXPO_PUBLIC_SUPABASE_URL)
  if (supabaseUrl.protocol !== 'https:') {
    throw new Error('the Supabase URL must use HTTPS')
  }
} catch (error) {
  console.error(`Netlify build cannot continue: ${error.message}`)
  process.exit(1)
}

const build = spawnSync(
  process.execPath,
  [path.join(__dirname, 'static-host-build.js')],
  {
    cwd: path.join(__dirname, '..'),
    env: {...process.env, CHAPCHAP_NETLIFY_BUILD: '1'},
    stdio: 'inherit',
  },
)

if (build.error) throw build.error
if (build.status !== 0) process.exit(build.status ?? 1)
