import {type Client} from '@atproto/lex'

import {type app} from '#/lexicons'
import {FollowingFeedAPI} from './following'
import {type FeedAPI, type FeedAPIResponse} from './types'

/**
 * The home feed uses only the account's Following timeline. ChapChap does not
 * currently operate a Discover feed, so the exhausted timeline stays exhausted
 * rather than silently querying an inherited upstream generator.
 */
export class HomeFeedAPI implements FeedAPI {
  private client: Client
  private following: FollowingFeedAPI

  constructor({client}: {client: Client; userInterests?: string}) {
    this.client = client
    this.following = new FollowingFeedAPI({client})
  }

  private reset() {
    this.following = new FollowingFeedAPI({client: this.client})
  }

  peekLatest(): Promise<app.bsky.feed.defs.FeedViewPost> {
    return this.following.peekLatest()
  }

  async fetch({
    cursor,
    limit,
  }: {
    cursor: string | undefined
    limit: number
  }): Promise<FeedAPIResponse> {
    if (!cursor) this.reset()
    return this.following.fetch({cursor, limit})
  }
}
