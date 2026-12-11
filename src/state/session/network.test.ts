import {
  assertAllowedBackendUrl,
  assertAllowedSessionBackendUrl,
  getAllowedBackendHosts,
} from './network'

describe('retired backend URL guard', () => {
  it.each([
    'https://bsky.social/xrpc/app.bsky.feed.getTimeline',
    'https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts',
    'https://cdn.bsky.app/image.png',
    'https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts',
    'https://media.bsky.network/video.mp4',
    'https://bsky.social/xrpc/chat.bsky.convo.listConvos',
    'https://atproto.com/docs',
    'https://plc.atproto.com/did',
  ])('rejects %s', url => {
    expect(() => assertAllowedBackendUrl(url)).toThrow(
      'Blocked retired backend',
    )
  })

  it('allows Supabase and other user-content URLs on the general fetch guard', () => {
    expect(() =>
      assertAllowedBackendUrl('https://example.supabase.co/rest/v1/posts'),
    ).not.toThrow()
    expect(() =>
      assertAllowedBackendUrl('https://example.com/image.png'),
    ).not.toThrow()
  })

  it('restricts session backend hosts to the configured Supabase host and ChapChap', () => {
    expect([...getAllowedBackendHosts()].sort()).toEqual([
      'chapchap.app',
      'test.supabase.co',
    ])
    expect(() =>
      assertAllowedSessionBackendUrl('https://test.supabase.co/rest/v1/posts'),
    ).not.toThrow()
    expect(() =>
      assertAllowedSessionBackendUrl('https://chapchap.app/xrpc/example'),
    ).not.toThrow()
    expect(() =>
      assertAllowedSessionBackendUrl('https://example.com/xrpc/example'),
    ).toThrow('Blocked non-ChapChap backend request')
  })
})
