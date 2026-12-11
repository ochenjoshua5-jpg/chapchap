import {type Client, type XrpcRequestParams} from '@atproto/lex'

import {UnsupportedFeatureError} from '#/lib/errors'
import {app} from '#/lexicons'
import {type FeedAPI, type FeedAPIResponse} from './types'

type GetActorLikesParams = XrpcRequestParams<
  typeof app.bsky.feed.getActorLikes.main
>

/**
 * Profile Likes is intentionally unavailable: the ChapChap engine has no
 * `getActorLikes` route, so don't forward this through the session client.
 */
export class LikesFeedAPI implements FeedAPI {
  constructor(_options: {client: Client; feedParams: GetActorLikesParams}) {}

  peekLatest(): Promise<app.bsky.feed.defs.FeedViewPost> {
    return Promise.reject(
      new UnsupportedFeatureError('profile likes', {
        nsid: 'app.bsky.feed.getActorLikes',
      }),
    )
  }

  fetch({
    cursor: _cursor,
    limit: _limit,
  }: {
    cursor: string | undefined
    limit: number
  }): Promise<FeedAPIResponse> {
    return Promise.reject(
      new UnsupportedFeatureError('profile likes', {
        nsid: 'app.bsky.feed.getActorLikes',
      }),
    )
  }
}
