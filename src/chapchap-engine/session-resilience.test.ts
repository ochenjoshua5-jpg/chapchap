jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')

import {didForUser} from './auth'
import {ChapChapSession} from './ChapChapSession'

/**
 * A signed-in request must never be reported as \"signed out\".
 *
 * The profile screen's full-screen error came from two engine behaviours that
 * this file pins:
 *
 * 1. Every 401 counted as \"the access token expired\", so an RLS refusal - or a
 *    policy that evaluates `auth.uid()` to null - rotated the refresh token and,
 *    when that failed too, destroyed a live session.
 * 2. Nothing retried the original request with the token that refresh produced,
 *    so the failure surfaced even when the rotation had worked.
 */

const ME = '11111111-1111-4111-8111-111111111111'
const SCHOOL = '33333333-3333-4333-8333-333333333333'
const MY_DID = didForUser(ME)

const PROFILE = {
  id: ME,
  school_id: SCHOOL,
  handle: 'me.naalya.ug',
  display_name: 'Me',
  role: 'student',
  verified: false,
  avatar_path: null,
  description: '',
  created_at: '2026-12-01T00:00:00Z',
}

function makeSession(fetch: typeof globalThis.fetch, hooks: any = {}) {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'anon'
  return new ChapChapSession(
    {
      accessJwt: 'old-token',
      refreshJwt: 'refresh-1',
      did: MY_DID,
      handle: 'me.naalya.ug',
      email: 'me@x.test',
      emailConfirmed: true,
      active: true,
    } as never,
    {fetch, ...hooks} as never,
  )
}

describe('session resilience', () => {
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('retries the original request once with the refreshed token', async () => {
    const seen: {path: string; auth: string}[] = []
    let refreshed = false
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const raw = typeof input === 'string' ? input : String(input)
      const path = raw.replace(/^https?:\/\/[^/]+/, '').split('?')[0]
      const auth = new Headers(init?.headers).get('authorization') ?? ''
      seen.push({path, auth})
      const ok = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), {
          status,
          headers: {'Content-Type': 'application/json'},
        })

      if (path === '/auth/v1/token') {
        refreshed = true
        return ok({
          access_token: 'new-token',
          refresh_token: 'refresh-2',
          token_type: 'bearer',
          expires_in: 3600,
          user: {id: ME, email: 'me@x.test', email_confirmed_at: '2026-01-01'},
        })
      }
      if (path === '/auth/v1/user') {
        // The old token is rejected the way PostgREST rejects an expired JWT.
        if (auth === 'Bearer old-token') {
          return ok({code: 'PGRST303', message: 'JWT expired'}, 401)
        }
        return ok({id: ME, email: 'me@x.test'})
      }
      if (path === '/rest/v1/chapchap_profiles') {
        if (auth === 'Bearer old-token') {
          return ok({code: 'PGRST303', message: 'JWT expired'}, 401)
        }
        return ok([PROFILE])
      }
      if (path === '/rest/v1/chapchap_schools')
        return ok([{id: SCHOOL, name: 'Naalya SS', network_id: 'net-1'}])
      if (path === '/rest/v1/rpc/chapchap_profile_counts') return ok([])
      return ok([])
    }

    const session = makeSession(fetch)
    const res = await session.fetchHandler(
      `/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(MY_DID)}`,
      {method: 'GET'},
    )
    const body = await res.json()

    expect(refreshed).toBe(true)
    // The retry is what makes the refresh useful: the request that triggered it
    // has to succeed afterwards, not surface the 401.
    expect(res.status).toBe(200)
    expect(body.did).toBe(MY_DID)
    expect(body.handle).toBe('me.naalya.ug')
    // It really used the new token on the retry.
    expect(seen.some(s => s.auth === 'Bearer new-token')).toBe(true)
  })

  it('does not treat an RLS refusal as an expired session', async () => {
    let refreshCalls = 0
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const raw = typeof input === 'string' ? input : String(input)
      const path = raw.replace(/^https?:\/\/[^/]+/, '').split('?')[0]
      const ok = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), {
          status,
          headers: {'Content-Type': 'application/json'},
        })
      if (path === '/auth/v1/token') {
        refreshCalls++
        return ok({access_token: 'unused', refresh_token: 'unused'})
      }
      if (path === '/auth/v1/user') return ok({id: ME, email: 'me@x.test'})
      if (path === '/rest/v1/chapchap_profiles') {
        // A policy that sees no `auth.uid()`: PostgREST answers 401, but the
        // token itself is fine.
        return ok(
          {
            code: '42501',
            message: 'new row violates row-level security policy',
          },
          401,
        )
      }
      if (path === '/rest/v1/chapchap_schools')
        return ok([{id: SCHOOL, name: 'Naalya SS', network_id: 'net-1'}])
      return ok([])
    }

    const session = makeSession(fetch)
    const res = await session.fetchHandler(
      `/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(MY_DID)}`,
      {method: 'GET'},
    )

    // Not an auth problem: no refresh, no destroyed session, and crucially no
    // AuthenticationRequired for the UI to render as \"Sign in to continue\".
    expect(refreshCalls).toBe(0)
    expect(session.destroyed).toBe(false)
    const body = await res.json()
    expect(body.error).not.toBe('AuthenticationRequired')
    expect(res.status).toBe(403)
    expect(body.code).toBe('42501')
    expect(body.message).toBe('new row violates row-level security policy')
  })

  it('survives a transient refresh failure without destroying the session', async () => {
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const raw = typeof input === 'string' ? input : String(input)
      const path = raw.replace(/^https?:\/\/[^/]+/, '').split('?')[0]
      const ok = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), {
          status,
          headers: {'Content-Type': 'application/json'},
        })
      if (path === '/auth/v1/token') {
        // 503: Supabase is briefly unavailable, which must not log anyone out.
        return ok({message: 'service unavailable'}, 503)
      }
      if (path === '/auth/v1/user') {
        return ok({code: 'PGRST303', message: 'JWT expired'}, 401)
      }
      return ok([])
    }

    const session = makeSession(fetch)
    const res = await session.fetchHandler(
      `/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(MY_DID)}`,
      {method: 'GET'},
    )
    const body = await res.json()

    expect(session.destroyed).toBe(false)
    // A retryable server problem, not a logout prompt.
    expect(body.error).not.toBe('AuthenticationRequired')
    expect(body.error).not.toBe('ExpiredToken')
  })

  it('refreshes once for concurrent requests that expire together', async () => {
    let refreshCalls = 0
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const raw = typeof input === 'string' ? input : String(input)
      const path = raw.replace(/^https?:\/\/[^/]+/, '').split('?')[0]
      const auth = new Headers(init?.headers).get('authorization') ?? ''
      const ok = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), {
          status,
          headers: {'Content-Type': 'application/json'},
        })
      if (path === '/auth/v1/token') {
        refreshCalls++
        // Slow enough that the second caller arrives while this is in flight.
        await new Promise(r => setTimeout(r, 5))
        return ok({
          access_token: 'new-token',
          refresh_token: 'refresh-2',
          token_type: 'bearer',
          expires_in: 3600,
          user: {id: ME, email: 'me@x.test', email_confirmed_at: '2026-01-01'},
        })
      }
      if (path === '/auth/v1/user') {
        if (auth === 'Bearer old-token') {
          return ok({code: 'PGRST303', message: 'JWT expired'}, 401)
        }
        return ok({id: ME, email: 'me@x.test'})
      }
      if (path === '/rest/v1/chapchap_profiles') {
        if (auth === 'Bearer old-token') {
          return ok({code: 'PGRST303', message: 'JWT expired'}, 401)
        }
        return ok([PROFILE])
      }
      if (path === '/rest/v1/chapchap_schools')
        return ok([{id: SCHOOL, name: 'Naalya SS', network_id: 'net-1'}])
      if (path === '/rest/v1/rpc/chapchap_profile_counts') return ok([])
      return ok([])
    }

    const session = makeSession(fetch)
    const results = await Promise.all([
      session.fetchHandler(
        `/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(MY_DID)}`,
        {method: 'GET'},
      ),
      session.fetchHandler(
        `/xrpc/app.bsky.actor.getProfiles?actors=${encodeURIComponent(MY_DID)}`,
        {method: 'GET'},
      ),
    ])

    // Single-flight: one rotation serves both, which is what keeps a refresh
    // from invalidating itself under the profile screen's parallel reads.
    expect(refreshCalls).toBe(1)
    expect(results.every(r => r.status === 200)).toBe(true)
  })
})
