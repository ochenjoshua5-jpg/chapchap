import {type app} from '#/lexicons'
import {feedThreadToItems} from './adapt'

type ThreadViewPost = Extract<
  app.bsky.feed.getPostThread.$OutputBody['thread'],
  {$type: 'app.bsky.feed.defs#threadViewPost'}
>

function post(rkey: string): app.bsky.feed.defs.PostView {
  const uri = `at://did:web:chapchap.app/app.bsky.feed.post/${rkey}`
  return {
    $type: 'app.bsky.feed.defs#postView',
    uri: uri as app.bsky.feed.defs.PostView['uri'],
    cid: 'bafyreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    author: {
      $type: 'app.bsky.actor.defs#profileViewBasic',
      did: 'did:web:chapchap.app',
      handle: 'chapchap.app',
    },
    record: {
      $type: 'app.bsky.feed.post',
      text: rkey,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    indexedAt: '2026-01-01T00:00:00.000Z',
  }
}

function threadPost(
  rkey: string,
  extra: Partial<Omit<ThreadViewPost, '$type' | 'post'>> = {},
): ThreadViewPost {
  return {
    ...extra,
    post: post(rkey),
    $type: 'app.bsky.feed.defs#threadViewPost',
  }
}

describe('feedThreadToItems', () => {
  it('preserves parent, anchor, and reply depth for the existing renderer', () => {
    const response = threadPost('anchor', {
      parent: threadPost('parent'),
      replies: [threadPost('reply')],
    })

    const items = feedThreadToItems(response)

    expect(items.map(({uri, depth}) => ({uri, depth}))).toEqual([
      {
        uri: 'at://did:web:chapchap.app/app.bsky.feed.post/parent',
        depth: -1,
      },
      {
        uri: 'at://did:web:chapchap.app/app.bsky.feed.post/anchor',
        depth: 0,
      },
      {
        uri: 'at://did:web:chapchap.app/app.bsky.feed.post/reply',
        depth: 1,
      },
    ])
  })
})
