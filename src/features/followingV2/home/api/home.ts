import {type Client} from '@atproto/lex'
import {type app} from '#/lexicons'
import {FollowingFeedAPI} from './following'
import {type FeedAPI, type FeedAPIResponse, type FeedSource} from './types'

/** Home uses Following only. There is no ChapChap Discover feed yet. */
export class HomeFeedAPI implements FeedAPI {
  private following: FollowingFeedAPI

  constructor({client}: {client: Client; userInterests?: string}) {
    this.following = new FollowingFeedAPI({client})
  }

  async peekLatest({source}: {source?: FeedSource} = {}) {
    if (source === 'discover') return undefined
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
    // A persisted/legacy Discover page must not fall back to an upstream feed.
    if (source === 'discover') return {feed: []}
    void signal
    return this.following.fetch({cursor, since, limit})
  }
}
