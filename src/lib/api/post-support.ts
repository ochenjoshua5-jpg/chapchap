import {t} from '@lingui/core/macro'

import {UnsupportedFeatureError} from '#/lib/errors'

/**
 * Guard for the parts of the composer that the ChapChap engine cannot store.
 *
 * The engine keeps a post's record in `chapchap_posts` (text, facets, replies,
 * image embeds) and uploads bytes to `chapchap_blobs`. Video, quote posts, link
 * cards, record links, threadgates and postgates have no table or read path, so
 * a draft carrying one is refused up front - before any blob upload or repo
 * write happens - instead of writing a record the feed cannot render.
 *
 * Plain text, up to four images with alt text, links pasted inline, replies and
 * multi-post threads are supported.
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
    if (media?.type === 'video') {
      throw new UnsupportedFeatureError('video', {
        message: t`Video isn't supported yet. Try posting without the video.`,
      })
    }
    if (media?.type === 'gif') {
      // A GIF arrives as an animated video, so it needs the same missing path.
      throw new UnsupportedFeatureError('gif', {
        message: t`GIFs aren't supported yet. Try posting without the GIF.`,
      })
    }
    if (media?.type === 'gallery') {
      /*
       * The gallery embed (`app.bsky.embed.gallery`) is a different lexicon from
       * `app.bsky.embed.images`, and the engine only stores and renders the
       * latter. Refusing it here keeps a post from being saved with media that
       * would silently not render.
       */
      throw new UnsupportedFeatureError('galleries', {
        message: t`Galleries aren't supported yet. Post up to four images instead.`,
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
