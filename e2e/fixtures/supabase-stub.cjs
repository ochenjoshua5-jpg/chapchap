/*
 * A tiny stand-in for the Supabase endpoints the ChapChap engine talks to.
 *
 * The Playwright specs in ../ are deliberately backend-agnostic: they read the
 * school and code from `E2E_GUEST_SCHOOL` / `E2E_GUEST_CODE`, so they can run
 * against a development project or against this file. This stub exists so a
 * laptop can run them with nothing else installed:
 *
 *   node e2e/fixtures/supabase-stub.cjs        # http://127.0.0.1:54321
 *   E2E_GUEST_SCHOOL='Naalya SS Bweyogerere' E2E_GUEST_CODE=bwey123 …
 *
 * What it models, because the app depends on it:
 *
 *   - anonymous sign-in (`POST /auth/v1/signup` with no email) and password
 *     sign-in, with real JWT-shaped access tokens — parts of the app decode
 *     them;
 *   - the signup trigger: `chapchap_school_id` + `chapchap_invite_code` must
 *     match a school, otherwise `Invalid school or access code`;
 *   - migration 010's guest redeem: one grant row when the code is accepted, no
 *     rows when it is not, and `Too many attempts. Wait 15 minutes.` on the
 *     sixth failure of the same session inside 15 minutes;
 *   - migration 024's read scoping: a school grant reads one campus, and a
 *     guest without a grant reads nothing.
 *
 * It is not a Supabase implementation: no real hashing, no RLS, no migrations.
 * Database behaviour is proven separately in supabase/tests/.
 */
const http = require('node:http')

const PORT = Number(process.env.STUB_PORT || 54321)
const ORIGIN = `http://127.0.0.1:${PORT}`

const SCHOOLS = [
  {
    id: 'school-1',
    name: 'Naalya SS',
    handle_suffix: '.naalyass.ug',
    code: 'code123',
    post: {id: 'post-1', body: 'Welcome to Naalya SS Namugongo'},
    author: {
      id: '11111111-1111-4111-8111-111111111111',
      handle: 'student.naalyass.ug',
    },
  },
  {
    id: 'school-2',
    name: 'Naalya SS Bweyogerere',
    handle_suffix: '.bweyogerere.naalyass.ug',
    code: 'bwey123',
    post: {id: 'post-2', body: 'Welcome to Naalya SS Bweyogerere'},
    author: {
      id: '22222222-2222-4222-8222-111111111111',
      handle: 'student.bweyogerere.naalyass.ug',
    },
  },
  {
    id: 'school-3',
    name: 'Naalya SS Lugazi',
    handle_suffix: '.lugazi.naalyass.ug',
    code: 'lugazi123',
    post: {id: 'post-3', body: 'Welcome to Naalya SS Lugazi'},
    author: {
      id: '33333333-3333-4333-8333-111111111111',
      handle: 'student.lugazi.naalyass.ug',
    },
  },
]

const normaliseCode = code =>
  typeof code === 'string' ? code.replace(/^\s+|\s+$/g, '').toLowerCase() : ''

const attempts = new Map() // user id -> [timestamps]
const grants = new Map() // user id -> school
const users = new Map()
const anonymous = new Map()
let serial = 0

users.set('student@example.test', {
  id: SCHOOLS[0].author.id,
  email: 'student@example.test',
  password: 'secret123',
  handle: SCHOOLS[0].author.handle,
  email_confirmed_at: '2026-01-01T00:00:00Z',
})

const b64url = value => Buffer.from(JSON.stringify(value)).toString('base64url')
const accessTokenFor = user =>
  `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${b64url({
    sub: user.id,
    aud: 'authenticated',
    role: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 3600,
    session_id: `session-${user.id}`,
    ...(user.is_anonymous ? {is_anonymous: true} : {}),
  })}.sig`

const publicUser = ({password, ...rest}) => ({
  ...rest,
  email: rest.email ?? null,
})
const tokensFor = user => ({
  access_token: accessTokenFor(user),
  refresh_token: `refresh-${user.id}`,
  token_type: 'bearer',
  expires_in: 3600,
  user: publicUser(user),
})

const allUsers = () => [...users.values(), ...anonymous.values()]

function createAnonymousUser() {
  const id = `33333333-3333-4333-8333-${String(++serial).padStart(12, '0')}`
  const user = {id, is_anonymous: true, email: null, email_confirmed_at: null}
  anonymous.set(id, user)
  return user
}

function createUser({email, password, username, school}) {
  const id = `44444444-4444-4444-8444-${String(++serial).padStart(12, '0')}`
  const user = {
    id,
    email,
    password,
    handle: `${username}${school.handle_suffix}`,
    school_id: school.id,
    email_confirmed_at: null,
  }
  users.set(email, user)
  return user
}

function corsFor(req) {
  // The app's analytics calls use credentials: 'include', so the wildcard is
  // rejected by the browser; echo the origin instead.
  return {
    'access-control-allow-origin': req.headers.origin || '*',
    'access-control-allow-credentials': 'true',
    'access-control-allow-headers':
      req.headers['access-control-request-headers'] || '*',
    'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
    'access-control-expose-headers': '*',
    vary: 'origin',
  }
}

function json(res, req, body, status = 200) {
  res.writeHead(status, {
    ...corsFor(req),
    'content-type': 'application/json',
  })
  res.end(JSON.stringify(body))
}

function userFromRequest(req) {
  const token = (req.headers.authorization || '').replace('Bearer ', '')
  try {
    const {sub} = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString(),
    )
    return allUsers().find(user => user.id === sub)
  } catch {
    return undefined
  }
}

const schoolOf = code => SCHOOLS.find(school => school.code === code)
const schoolForGuest = user => (user ? grants.get(user.id) : undefined)

/** Migration 010: five failures in fifteen minutes, per session. */
function recordFailure(userId) {
  const now = Date.now()
  const recent = (attempts.get(userId) || []).filter(
    at => now - at < 15 * 60 * 1000,
  )
  recent.push(now)
  attempts.set(userId, recent)
  return recent.length >= 5
}

function profileRow(school, user) {
  return {
    id: user ? user.id : school.author.id,
    handle: user ? user.handle : school.author.handle,
    display_name: 'Student',
    school_id: school.id,
    role: 'student',
    verified: false,
    created_at: '2026-01-01T00:00:00Z',
  }
}

function postRow(school) {
  return {
    id: school.post.id,
    author_id: school.author.id,
    body: school.post.body,
    text: school.post.body,
    record: null,
    feed_topic: 'general',
    root_id: null,
    reply_to_id: null,
    quote_id: null,
    like_count: 1,
    repost_count: 0,
    reply_count: 0,
    created_at: '2026-12-01T09:00:00Z',
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, ORIGIN)
  let raw = ''
  req.on('data', chunk => (raw += chunk))
  req.on('end', () => {
    let body = {}
    try {
      body = raw ? JSON.parse(raw) : {}
    } catch {}
    console.log(req.method, url.pathname + url.search, raw.slice(0, 120))

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsFor(req))
      return res.end()
    }

    if (url.pathname === '/functions/v1/live-events/config') {
      return json(res, req, {feeds: []})
    }
    if (url.pathname === '/functions/v1/app-config/config') {
      return json(res, req, {liveNow: {allow: [], exceptions: []}})
    }
    if (url.pathname.startsWith('/functions/v1/')) {
      return json(res, req, {})
    }

    if (url.pathname === '/rest/v1/chapchap_schools') {
      const id = url.searchParams.get('id') || ''
      const schoolRows = SCHOOLS.filter(
        school => !id.startsWith('eq.') || school.id === id.slice(3),
      ).map(school => ({
        id: school.id,
        name: school.name,
        handle_suffix: school.handle_suffix,
        network_id: school.id,
      }))
      return json(res, req, schoolRows)
    }

    if (url.pathname === '/rest/v1/rpc/chapchap_guest_school') {
      const school = schoolForGuest(userFromRequest(req))
      return json(res, req, school?.id ?? null)
    }
    if (url.pathname === '/rest/v1/rpc/chapchap_guest_network') {
      return json(res, req, null)
    }

    if (url.pathname === '/auth/v1/signup' && !body.email && !body.password) {
      // Anonymous (guest) sign-in: supabase-js posts an empty body here.
      return json(res, req, tokensFor(createAnonymousUser()))
    }

    if (url.pathname === '/rest/v1/rpc/chapchap_guest_redeem') {
      const user = userFromRequest(req)
      if (!user) {
        return json(
          res,
          req,
          {code: '28000', message: 'Authentication required'},
          400,
        )
      }
      if (!user.is_anonymous) {
        return json(
          res,
          req,
          {
            code: 'P0001',
            message: 'Guest access is only available to guest sessions',
          },
          400,
        )
      }
      // Migration 010 checks the lockout before looking at the code.
      if ((attempts.get(user.id) || []).length >= 5) {
        return json(
          res,
          req,
          {code: 'P0001', message: 'Too many attempts. Wait 15 minutes.'},
          400,
        )
      }
      const school = SCHOOLS.find(s => s.id === body.p_school)
      const typed = normaliseCode(body.p_code)
      const accepted = Boolean(school) && school.code === typed
      if (!accepted) {
        // Migration 011 answers the fifth failure with the lockout itself.
        const locked = recordFailure(user.id)
        return json(
          res,
          req,
          [{granted: false, locked, school_id: null, network_id: null}],
          200,
        )
      }
      grants.set(user.id, school)
      attempts.delete(user.id)
      return json(res, req, [
        {
          granted: true,
          locked: false,
          school_id: school.id,
          network_id: school.id,
        },
      ])
    }

    if (url.pathname === '/auth/v1/signup') {
      const school = SCHOOLS.find(s => s.id === body?.data?.chapchap_school_id)
      const typed = normaliseCode(body?.data?.chapchap_invite_code)
      if (!school || school.code !== typed) {
        // What the Supabase signup trigger raises for a bad code.
        return json(
          res,
          req,
          {code: 'P0001', message: 'Invalid school or access code'},
          400,
        )
      }
      if (users.has(body.email)) {
        return json(
          res,
          req,
          {
            code: 422,
            error_code: 'user_already_exists',
            msg: 'User already registered',
          },
          422,
        )
      }
      const user = createUser({
        email: body.email,
        password: body.password,
        username: body.data.chapchap_username,
        school,
      })
      if (code === 'confirm123') {
        // Confirmation on: GoTrue answers 200 with the user and no session.
        return json(res, req, publicUser(user))
      }
      user.email_confirmed_at = '2026-01-01T00:00:00Z'
      return json(res, req, tokensFor(user))
    }

    if (url.pathname === '/auth/v1/token') {
      if (url.searchParams.get('grant_type') === 'refresh_token') {
        const user = allUsers().find(
          candidate => body.refresh_token === `refresh-${candidate.id}`,
        )
        return user
          ? json(res, req, tokensFor(user))
          : json(res, req, {msg: 'Invalid Refresh Token'}, 400)
      }
      const user = users.get(body.email)
      if (user && user.password === body.password) {
        return json(res, req, tokensFor(user))
      }
      return json(
        res,
        req,
        {error_code: 'invalid_credentials', msg: 'Invalid login credentials'},
        400,
      )
    }

    if (url.pathname === '/auth/v1/user') {
      const user = userFromRequest(req)
      if (!user) {
        return json(res, req, {msg: 'invalid claim: missing sub claim'}, 401)
      }
      return json(res, req, publicUser(user))
    }

    // GoTrue answers recovery requests with an empty 200 whether or not the
    // address belongs to an account: the form must not become an oracle.
    if (url.pathname === '/auth/v1/recover') {
      return json(res, req, {})
    }

    if (url.pathname === '/auth/v1/logout') {
      res.writeHead(204, corsFor(req))
      return res.end()
    }

    if (url.pathname === '/rest/v1/chapchap_profiles') {
      const user = userFromRequest(req)
      const school = schoolForGuest(user)
      const idParam = url.searchParams.get('id') || ''
      if (user?.is_anonymous) {
        // A guest has no profile row of its own; it reads the network it was
        // granted, exactly as the RLS policies would.
        if (!school) return json(res, req, [])
        const row = profileRow(school)
        const other = SCHOOLS.find(s => s !== school).author.id
        if (idParam.startsWith('eq.') && idParam !== 'eq.' + school.author.id) {
          return json(res, req, [])
        }
        if (idParam.startsWith('in.(') && !idParam.includes(school.author.id)) {
          return json(res, req, [])
        }
        if (idParam.startsWith('in.(') && idParam.includes(other)) {
          return json(res, req, [row])
        }
        return json(res, req, [row])
      }
      if (!user) return json(res, req, [])
      const own = SCHOOLS.find(s => s.id === user.school_id) || SCHOOLS[0]
      return json(res, req, [profileRow(own, user)])
    }

    // One seeded post per school, so a guest render proves reads, not layout.
    if (url.pathname === '/rest/v1/chapchap_posts' && req.method === 'GET') {
      const school = schoolForGuest(userFromRequest(req))
      return json(res, req, school ? [postRow(school)] : [])
    }

    // Everything else reads empty and accepts writes, so the shell can render.
    if (req.method === 'GET' || req.method === 'HEAD') {
      return json(res, req, [])
    }
    return json(res, req, [], 201)
  })
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`supabase stub on ${ORIGIN}`)
})
