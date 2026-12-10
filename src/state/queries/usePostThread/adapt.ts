import {app} from '#/lexicons'
import * as bsky from '#/types/bsky'
import {postViewToThreadPlaceholder} from './views'

type FeedThreadNode = app.bsky.feed.getPostThread.$OutputBody['thread']
type V2ThreadItem = app.bsky.unspecced.getPostThreadV2.ThreadItem

/**
 * Adapt the standard feed thread response into the shape consumed by the
 * existing thread renderer. ChapChap serves `getPostThread`, not the
 * experimental V2 thread endpoints.
 */
export function feedThreadToItems(thread: FeedThreadNode): V2ThreadItem[] {
  const items: V2ThreadItem[] = []

  function appendNode(node: FeedThreadNode, depth: number) {
    if (bsky.isType(app.bsky.feed.defs.threadViewPost, node)) {
      const placeholder = postViewToThreadPlaceholder(node.post)
      items.push({...placeholder, depth})
    } else if (bsky.isType(app.bsky.feed.defs.notFoundPost, node)) {
      items.push({
        $type: 'app.bsky.unspecced.getPostThreadV2#threadItem',
        uri: node.uri,
        depth,
        value: {$type: 'app.bsky.unspecced.defs#threadItemNotFound'},
      })
    } else if (bsky.isType(app.bsky.feed.defs.blockedPost, node)) {
      items.push({
        $type: 'app.bsky.unspecced.getPostThreadV2#threadItem',
        uri: node.uri,
        depth,
        value: {
          $type: 'app.bsky.unspecced.defs#threadItemBlocked',
          author: node.author,
        },
      })
    }
  }

  function appendReplies(
    node: app.bsky.feed.defs.ThreadViewPost,
    depth: number,
  ) {
    for (const reply of node.replies ?? []) {
      appendNode(reply, depth + 1)
      if (bsky.isType(app.bsky.feed.defs.threadViewPost, reply)) {
        appendReplies(reply, depth + 1)
      }
    }
  }

  if (bsky.isType(app.bsky.feed.defs.threadViewPost, thread)) {
    const parents: FeedThreadNode[] = []
    let parent = thread.parent
    while (parent) {
      parents.unshift(parent)
      parent = bsky.isType(app.bsky.feed.defs.threadViewPost, parent)
        ? parent.parent
        : undefined
    }
    parents.forEach((node, index) => appendNode(node, index - parents.length))
    appendNode(thread, 0)
    appendReplies(thread, 0)
  } else {
    appendNode(thread, 0)
  }

  return items
}
