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
      service: 'https://example.supabase.co',
    },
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
  let warningMessages: string[]

  beforeEach(() => {
    warningMessages = []
    warn = jest
      .spyOn(console, 'warn')
      .mockImplementation((message: unknown) => {
        if (typeof message === 'string') warningMessages.push(message)
      })
  })

  afterEach(() => {
    warn.mockRestore()
  })

  it('fails closed for unknown built-in feed URIs', async () => {
    const session = createSession()
    const feed = encodeURIComponent(
      'at://chapchap.app/app.bsky.feed.generator/unknown-feed',
    )

    const res = await session.fetchHandler(
      `/xrpc/app.bsky.feed.getFeed?feed=${feed}`,
      {
        method: 'GET',
        headers: {'content-type': 'application/json'},
      },
    )

    expect(res.status).toBe(404)
    await expect(res.json()).resolves.toEqual({
      error: 'NotFound',
      message: 'NotFound',
    })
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

    // `repo.getRecord` and `repo.applyWrites` are implemented, so they are
    // intentionally absent from the unimplemented-method list below.
    for (const nsid of [
      'app.bsky.feed.getFeedGenerator',
      'app.bsky.graph.getList',
      'app.bsky.graph.getLists',
      'app.bsky.graph.getListsWithMembership',
      'app.bsky.graph.getListMutes',
      'app.bsky.graph.getListBlocks',
      'app.bsky.graph.getActorStarterPacks',
      'app.bsky.graph.getStarterPacksWithMembership',
      'app.bsky.graph.searchStarterPacksV2',
      'app.bsky.graph.getStarterPack',
      'app.bsky.feed.getActorFeeds',
      'app.bsky.feed.getPostThreadV2',
      'app.bsky.draft.getDrafts',
      'app.bsky.draft.createDraft',
      'app.bsky.draft.updateDraft',
      'app.bsky.draft.deleteDraft',
      'app.bsky.labeler.getServices',
      'app.bsky.notification.getGroupedNotifications',
      'app.bsky.notification.getPreferences',
      'app.bsky.notification.putPreferencesV2',
      'app.bsky.unspecced.getConfig',
      'app.bsky.unspecced.getPopularFeedGenerators',
      'app.bsky.unspecced.getSuggestedFeeds',
      'app.bsky.unspecced.getTrends',
      'app.bsky.ageassurance.getConfig',
      'app.bsky.ageassurance.getState',
      'app.bsky.ageassurance.begin',
      'chat.bsky.convo.getLog',
      'chat.bsky.convo.getUnreadCounts',
      'chat.bsky.group.getJoinLinkPreviews',
      'com.atproto.repo.listRecords',
      'com.atproto.server.getServiceAuth',
      'tools.ozone.inbox.getUnreadCount',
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

    const listWarnings = warningMessages.filter(m =>
      m.includes('app.bsky.graph.getLists'),
    )
    const chatWarnings = warningMessages.filter(m =>
      m.includes('chat.bsky.convo.listConvos'),
    )

    expect(listWarnings).toHaveLength(1)
    expect(chatWarnings).toHaveLength(1)
  })
})
