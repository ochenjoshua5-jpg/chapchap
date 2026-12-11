import {type Client} from '@atproto/lex'
import {type app} from '#/lexicons'
import {FollowingFeedAPI} from './following'
import {type FeedAPI, type FeedAPIResponse, type FeedSource} from './types'

/** Home uses the chronological Following timeline; no ChapChap Discover exists. */
export class HomeFeedAPI implements FeedAPI {
  private following: FollowingFeedAPI

  constructor({client}: {client: Client; userInterests?: string}) {
    this.following = new FollowingFeedAPI({client})
  }

  async peekLatest(_: {source?: FeedSource} = {}) {
    return this.following.peekLatest()
  }

  async fetch({
    cursor,
    since,
    source,
    limit,
    signal,
  }: {
    cursor: string | undefined
    since?: string
    source?: FeedSource
    limit: number
    signal?: AbortSignal
  }): Promise<FeedAPIResponse> {
    void signal
    // A stale Discover page has an incompatible cursor. Restart chronologically
    // rather than requesting the inherited upstream generator or showing blank.
    const isFollowingFallback = source === 'discover'
    return this.following.fetch({
      cursor: isFollowingFallback ? undefined : cursor,
      since: isFollowingFallback ? undefined : since,
      limit,
    })
  }
}
