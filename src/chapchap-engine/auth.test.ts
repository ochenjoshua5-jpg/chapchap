import {isValidDid, isValidHandle} from '@atproto/syntax'

import {createAuthRouter, didForUser} from './auth'

type User = {id: string; email: string; handle: string; password: string}

function mockSupabase() {
  const users: User[] = []
  const hosts: string[] = []
  let serial = 0
  const json = (value: unknown, status = 200) => Response.json(value, {status})
  const fetcher: typeof fetch = async (input, init) => {
    const u = new URL(String(input))
    hosts.push(u.origin)
    const data = init?.body ? JSON.parse(String(init.body)) : {}
    const headers = new Headers(init?.headers)
    const token = headers.get('authorization')?.replace('Bearer ', '')
    if (u.pathname === '/rest/v1/chapchap_schools') {
      return json([{id: 'school', handle_suffix: '.naalyass.ug'}])
    }
    if (u.pathname === '/auth/v1/signup') {
      // Mimics the database signup trigger. This is NOT an integration test.
      if (data.data.chapchap_invite_code !== 'valid')
        return json({error: 'invalid'}, 400)
      const user = {
        id: `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`,
        email: data.email,
        handle: `${data.data.chapchap_username}.naalyass.ug`,
        password: data.password,
      }
      users.push(user)
      return json({
        access_token: `access-${user.id}`,
        refresh_token: `refresh-${user.id}`,
        user,
      })
    }
    if (u.pathname === '/auth/v1/token') {
      const user = users.find(x =>
        u.searchParams.get('grant_type') === 'password'
          ? x.email === data.email && x.password === data.password
          : data.refresh_token === `refresh-${x.id}`,
      )
      return user
        ? json({
            access_token: `access-${user.id}`,
            refresh_token: `refresh-${user.id}`,
            user,
          })
        : json({}, 401)
    }
    if (u.pathname === '/auth/v1/user') {
      const user = users.find(x => token === `access-${x.id}`)
      return user ? json(user) : json({}, 401)
    }
    if (u.pathname === '/rest/v1/chapchap_profiles') {
      const current = users.find(x => token === `access-${x.id}`)
      if (!current) return json({}, 401)
      const id = u.searchParams.get('id')?.slice(3)
      const handle = u.searchParams.get('handle')?.slice(3)
      return json(
        users
          .filter(x => x.id === id || x.handle === handle)
          .map(({id: uid, handle: h}) => ({id: uid, handle: h})),
      )
    }
    if (u.pathname === '/auth/v1/logout')
      return new Response(null, {status: 204})
    return json({}, 404)
  }
  return {fetcher, hosts}
}

describe('Supabase auth router', () => {
  it('creates local PLC-shaped identifiers deterministically', () => {
    const id = '11111111-1111-4111-8111-111111111111'
    expect(didForUser(id)).toMatch(/^did:plc:[a-z2-7]{24}$/)
    expect(isValidDid(didForUser(id))).toBe(true)
    expect(didForUser(id)).toBe(didForUser(id))
  })

  it('routes signup, login, refresh, session and logout to the configured host', async () => {
    const mock = mockSupabase()
    const route = createAuthRouter({
      url: 'https://project.supabase.co',
      anonKey: 'anon',
      fetch: mock.fetcher,
    })
    const call = (method: string, body?: object, token?: string) =>
      route(`/xrpc/${method}`, {
        method: 'POST',
        body: body ? JSON.stringify(body) : undefined,
        headers: token ? {authorization: `Bearer ${token}`} : {},
      })
    const bad = await call('com.atproto.server.createAccount', {
      handle: 'alice.naalyass.ug',
      email: 'alice@example.test',
      password: 'pass',
      inviteCode: 'wrong',
    })
    expect(bad.ok).toBe(false)
    for (const name of ['alice', 'bob']) {
      const created = await call('com.atproto.server.createAccount', {
        handle: `${name}.naalyass.ug`,
        email: `${name}@example.test`,
        password: 'pass',
        inviteCode: 'valid',
      })
      expect(created.ok).toBe(true)
      expect(isValidHandle((await created.json()).handle)).toBe(true)
    }
    const loggedIn = await call('com.atproto.server.createSession', {
      identifier: 'alice@example.test',
      password: 'pass',
    })
    const session = await loggedIn.json()
    const resumed = await call(
      'com.atproto.server.getSession',
      undefined,
      session.accessJwt,
    )
    expect((await resumed.json()).did).toBe(session.did)
    const refreshed = await call(
      'com.atproto.server.refreshSession',
      undefined,
      session.refreshJwt,
    )
    expect((await refreshed.json()).handle).toBe('alice.naalyass.ug')
    const resolved = await route(
      '/xrpc/com.atproto.identity.resolveHandle?handle=alice.naalyass.ug',
      {headers: {authorization: `Bearer ${session.accessJwt}`}},
    )
    expect((await resolved.json()).did).toBe(session.did)
    expect(
      (
        await call(
          'com.atproto.server.deleteSession',
          undefined,
          session.refreshJwt,
        )
      ).ok,
    ).toBe(true)
    expect(new Set(mock.hosts)).toEqual(
      new Set(['https://project.supabase.co']),
    )
  })
})
