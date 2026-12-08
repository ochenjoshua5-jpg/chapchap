import {ChapChapSession} from './ChapChapSession'

function createSession() {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key'

  return new ChapChapSession(
    {
      accessJwt: 'test-access-token',
      refreshJwt: 'test-refresh-token',
      did: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa',
      handle: 'tester.chapchap.app',
      email: 'tester@example.com',
      emailConfirmed: true,
      active: true,
    } as never,
    {} as never,
  )
}

function callXrpc(session: ChapChapSession, nsid: string) {
  return session.fetchHandler(`/xrpc/${nsid}`, {
    method: 'GET',
    headers: {'content-type': 'application/json'},
  })
}

describe('ChapChapSession stub XRPC handling', () => {
  let warn: jest.SpyInstance

  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warn.mockRestore()
  })

  it('answers unimplemented methods with 501 MethodNotImplemented', async () => {
    const session = createSession()

    // `graph.getList` backs list screens and has no Supabase table yet.
    const res = await callXrpc(session, 'app.bsky.graph.getList')

    expect(res.status).toBe(501)
    await expect(res.json()).resolves.toEqual({
      error: 'MethodNotImplemented',
      message: 'app.bsky.graph.getList',
    })
  })

  it('identifies the missing method in the response body', async () => {
    const session = createSession()

    // `com.atproto.repo.applyWrites` is implemented now (see
    // apply-writes.test.ts), so the unimplemented list no longer includes it.
    for (const nsid of [
      'app.bsky.feed.getFeedGenerator',
      'app.bsky.graph.getStarterPack',
      'app.bsky.graph.getList',
    ]) {
      const res = await callXrpc(session, nsid)
      expect(res.status).toBe(501)
      await expect(res.json()).resolves.toMatchObject({
        error: 'MethodNotImplemented',
        message: nsid,
      })
    }
  })

  it('warns once per unimplemented method per session', async () => {
    const session = createSession()

    await callXrpc(session, 'app.bsky.graph.getLists')
    await callXrpc(session, 'app.bsky.graph.getLists')
    await callXrpc(session, 'chat.bsky.convo.listConvos')

    const messages = warn.mock.calls.map(args => String(args[0]))
    const listWarnings = messages.filter(m =>
      m.includes('app.bsky.graph.getLists'),
    )
    const chatWarnings = messages.filter(m =>
      m.includes('chat.bsky.convo.listConvos'),
    )

    expect(listWarnings).toHaveLength(1)
    expect(chatWarnings).toHaveLength(1)
  })
})
