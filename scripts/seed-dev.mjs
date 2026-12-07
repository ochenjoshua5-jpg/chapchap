/**
 * Local-only ChapChap dev seeder.
 *
 * Reads SUPABASE_SERVICE_KEY and EXPO_PUBLIC_SUPABASE_URL from the shell
 * environment. It never reads or writes secrets from the repository. It uses
 * the Supabase service_role key, so it bypasses RLS and can create auth users
 * and rows directly. Only run this against the confirmed DEV project.
 *
 * It:
 * - creates/prints two sample admin account passwords once,
 * - provisions a one-time dev invite access code for Naalya SS Namugongo,
 * - inserts about 20 clearly-labelled SAMPLE posts.
 */
const {crypto} = await import('node:crypto')

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY
if (!SUPABASE_URL || !SERVICE_KEY) {
  throw new Error(
    'Set EXPO_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_KEY in the shell environment',
  )
}

const origin = new URL(SUPABASE_URL).origin
const adminHeaders = {
  apikey: SERVICE_KEY,
  Authorization: `Bearer ${SERVICE_KEY}`,
  'Content-Type': 'application/json',
  Accept: 'application/json',
}

function sha256Hex(text) {
  const buf = Buffer.from(text, 'utf8')
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function randomPassword(length = 22) {
  const chars =
    'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&-_=+'
  let out = ''
  for (let i = 0; i < length; i++) out += chars[crypto.randomInt(chars.length)]
  return out
}

async function json(path, init = {}) {
  const res = await fetch(`${origin}${path}`, {
    ...init,
    headers: {...adminHeaders, ...init.headers},
  })
  const text = await res.text()
  let data
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = {raw: text}
  }
  if (!res.ok) {
    const err = new Error(
      `Supabase ${init.method || 'GET'} ${path} failed (${res.status}): ${JSON.stringify(data)}`,
    )
    err.status = res.status
    err.body = data
    throw err
  }
  return data
}

async function listAuthUsers() {
  // Supabase admin list may paginate; dev project is tiny, so one page is enough.
  return json('/auth/v1/admin/users', {method: 'GET'})
}

async function findOrCreateAdminUser(email, password, role, schoolId, handle) {
  const users = await listAuthUsers()
  const existing = Array.isArray(users)
    ? users.find(u => u.email === email)
    : null
  if (existing) {
    console.log(`Using existing auth user ${email} id ${existing.id}`)
    return existing.id
  }
  const created = await json('/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
      user_metadata: {role, school_id: schoolId},
    }),
  })
  if (!created.id)
    throw new Error(
      `Admin user creation did not return an id: ${JSON.stringify(created)}`,
    )
  console.log(
    `Created admin user ${email} id ${created.id} password: ${password}`,
  )
  return created.id
}

async function upsertProfile(id, schoolId, handle, role) {
  await json(`/rest/v1/chapchap_profiles?on_conflict=id`, {
    method: 'POST',
    body: JSON.stringify([
      {
        id,
        school_id: schoolId,
        handle,
        role,
        display_name: handle,
        verified: true,
      },
    ]),
  })
}

async function insertSamplePosts(authorIds) {
  const now = new Date()
  const topics = ['general', 'announcements', 'study-tips', 'events']
  const posts = []
  for (let i = 0; i < 20; i++) {
    const author = authorIds[i % authorIds.length]
    const createdAt = new Date(now.getTime() - i * 3600000).toISOString()
    posts.push({
      author_id: author,
      body: `SAMPLE post ${i + 1}: This is clearly-labelled sample data for ChapChap dev testing. ${topics[i % topics.length]}.`,
      feed_topic: 'general',
      created_at: createdAt,
    })
  }
  await json('/rest/v1/chapchap_posts?on_conflict=id', {
    method: 'POST',
    body: JSON.stringify(posts),
  })
  console.log(`Inserted ${posts.length} SAMPLE posts`)
}

async function setDevInviteCode(schoolId, code) {
  const hash = sha256Hex(code)
  await json(`/rest/v1/chapchap_schools?id=eq.${schoolId}`, {
    method: 'PATCH',
    body: JSON.stringify({invite_code_hash: `\\\\x${hash}`}),
  })
  console.log(
    `Provisioned dev invite access code for school ${schoolId}: ${code}`,
  )
}

async function main() {
  // Pick one school on the seeded Naalya network for dev signups.
  const schools = await json(
    '/rest/v1/chapchap_schools?select=id%2Cname%2Chandle_suffix&order=name.asc',
  )
  const school =
    schools.find(s => s.name === 'Naalya SS Namugongo') || schools[0]
  if (!school)
    throw new Error('No schools found; run the ChapChap migration first')

  const devCode = `chapchap-dev-${crypto.randomInt(100000, 999999)}`
  await setDevInviteCode(school.id, devCode)

  const passwords = {}
  const admin1Id = await findOrCreateAdminUser(
    'admin1@example.test',
    (passwords.admin1 = randomPassword()),
    'admin',
    school.id,
    'admin1.naalyass.ug',
  )
  const admin2Id = await findOrCreateAdminUser(
    'admin2@example.test',
    (passwords.admin2 = randomPassword()),
    'admin',
    school.id,
    'admin2.naalyass.ug',
  )

  await upsertProfile(admin1Id, school.id, 'admin1.naalyass.ug', 'admin')
  await upsertProfile(admin2Id, school.id, 'admin2.naalyass.ug', 'admin')
  await insertSamplePosts([admin1Id, admin2Id])

  console.log(
    'Dev seed complete. Admin passwords above were printed once and are not stored by this script.',
  )
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
