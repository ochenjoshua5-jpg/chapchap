import {t} from '@lingui/core/macro'

import {UnsupportedFeatureError} from '#/lib/errors'

/**
 * Guard for the parts of the composer that the ChapChap engine cannot store.
 *
 * The engine keeps a post's text, facets and reply refs in `chapchap_posts`,
 * and nothing else: there are no tables (and none are being added) for image,
 * video, link-card or record embeds, threadgates or postgates. Writing a
 * record that carries one of those would either silently drop it or leave rows
 * the feed cannot render, so those drafts are refused up front - before any
 * blob upload or repo write happens.
 *
 * Plain text, links pasted inline, replies and multi-post threads are fine.
 */

/** Structural shape of `ThreadDraft`, kept loose so this module stays pure. */
export type ThreadDraftLike = {
  posts: readonly {
    embed: {
      quote?: unknown
      link?: {uri: string} | undefined
      media?: {type: string} | undefined
    }
  }[]
  threadgate: readonly {type: string}[]
  postgate: {
    embeddingRules?: readonly unknown[] | undefined
    detachedEmbeddingUris?: readonly unknown[] | undefined
  }
}

/**
 * Links that resolve to an atproto record (a quote post, a list, a feed or a
 * starter pack) can't be stored either; plain external links are fine because
 * no embed record is written for them.
 */
function isRecordLink(uri: string): boolean {
  if (uri.startsWith('at://')) return true
  return /(?:^|\/)(?:feed|lists|starter-pack(?:-short)?)\//.test(uri)
}

export function assertPostSupported(thread: ThreadDraftLike) {
  for (const post of thread.posts) {
    const {media, quote, link} = post.embed
    if (media) {
      if (media.type === 'video') {
        throw new UnsupportedFeatureError('video', {
          message: t`Video isn't supported yet. Try posting without the video.`,
        })
      }
      throw new UnsupportedFeatureError('images', {
        message: t`Images and GIFs aren't supported yet. Try posting without them.`,
      })
    }
    if (quote) {
      throw new UnsupportedFeatureError('quote posts', {
        message: t`Quote posts aren't supported yet. Try posting the link as text.`,
      })
    }
    if (link && isRecordLink(link.uri)) {
      throw new UnsupportedFeatureError('record links', {
        message: t`Links to feeds, lists and starter packs aren't supported yet.`,
      })
    }
  }

  if (thread.threadgate.some(rule => rule.type !== 'everybody')) {
    throw new UnsupportedFeatureError('reply settings', {
      message: t`Reply settings aren't supported yet. Everyone can reply for now.`,
    })
  }

  if (
    thread.postgate.embeddingRules?.length ||
    thread.postgate.detachedEmbeddingUris?.length
  ) {
    throw new UnsupportedFeatureError('embed controls', {
      message: t`Embed controls aren't supported yet.`,
    })
  }
}
