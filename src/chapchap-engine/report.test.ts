jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')

import {ChapChapSession} from './ChapChapSession'
import {didForUser} from './auth'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const TARGET_ID = '22222222-2222-4222-8222-222222222222'
const SCHOOL_ID = '33333333-3333-4333-8333-333333333333'
const POST_ID = '44444444-4444-4444-8444-444444444444'

function reportFetch() {
  const inserts: unknown[] = []
  const profiles = [
    {
      id: USER_ID,
      school_id: SCHOOL_ID,
      handle: 'reporter.school.test',
      display_name: 'Reporter',
      role: 'student',
      verified: false,
      created_at: '2026-12-01T00:00:00Z',
    },
    {
      id: TARGET_ID,
      school_id: SCHOOL_ID,
      handle: 'target.school.test',
      display_name: 'Target',
      role: 'student',
      verified: false,
      created_at: '2026-12-01T00:00:00Z',
    },
  ]
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input)
    const method = (init?.method ?? 'GET').toUpperCase()
    const ok = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: {'Content-Type': 'application/json'},
      })

    if (url.includes('/auth/v1/user')) {
      return ok({id: USER_ID, email: 'reporter@example.test'})
    }
    if (url.includes('/rest/v1/chapchap_profiles') && method === 'GET') {
      return ok(profiles)
    }
    if (url.includes('/rest/v1/chapchap_schools') && method === 'GET') {
      return url.includes('select=network_id')
        ? ok([{network_id: 'network-1'}])
        : ok([{id: SCHOOL_ID, name: 'School'}])
    }
    if (url.includes('/rest/v1/chapchap_reports') && method === 'POST') {
      inserts.push(JSON.parse(String(init?.body)))
      return ok([], 201)
    }
    return ok([])
  }
  return {fetch, inserts}
}

function createSession(fetch: typeof globalThis.fetch) {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key'
  return new ChapChapSession(
    {
      accessJwt: 'test-access-token',
      refreshJwt: 'test-refresh-token',
      did: didForUser(USER_ID),
      handle: 'reporter.school.test',
      email: 'reporter@example.test',
      emailConfirmed: true,
      active: true,
    } as never,
    {fetch} as never,
  )
}

async function submit(session: ChapChapSession, payload: unknown) {
  return session.fetchHandler('/xrpc/com.atproto.moderation.createReport', {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify(payload),
  })
}

describe('ChapChap in-app report XRPC', () => {
  it('stores post reports with the authenticated pupil as reporter', async () => {
    const mock = reportFetch()
    const session = createSession(mock.fetch)
    const response = await submit(session, {
      reasonType: 'tools.ozone.report.defs#reasonMisleadingSpam',
      reason: 'Repeated links',
      subject: {
        $type: 'com.atproto.repo.strongRef',
        uri: `at://${didForUser(TARGET_ID)}/app.bsky.feed.post/${POST_ID}`,
        cid: 'bafyreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      },
    })

    expect(response.status).toBe(200)
    expect(mock.inserts).toEqual([
      [
        {
          reporter_id: USER_ID,
          post_id: POST_ID,
          subject_id: null,
          reason:
            'tools.ozone.report.defs#reasonMisleadingSpam: Repeated links',
        },
      ],
    ])
  })

  it('resolves profile report DIDs and stores the profile UUID', async () => {
    const mock = reportFetch()
    const session = createSession(mock.fetch)
    const response = await submit(session, {
      reasonType: 'tools.ozone.report.defs#reasonHarassmentTargeted',
      reason: 'Targeted abuse',
      subject: {
        $type: 'com.atproto.admin.defs#repoRef',
        did: didForUser(TARGET_ID),
      },
    })

    expect(response.status).toBe(200)
    expect(mock.inserts).toEqual([
      [
        {
          reporter_id: USER_ID,
          post_id: null,
          subject_id: TARGET_ID,
          reason:
            'tools.ozone.report.defs#reasonHarassmentTargeted: Targeted abuse',
        },
      ],
    ])
  })
})
