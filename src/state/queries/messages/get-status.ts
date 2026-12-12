import {useQuery} from '@tanstack/react-query'

import {isChapchapSurfaceEnabled} from '#/lib/chapchap-surfaces'
import {useChatClient, useSession} from '#/state/session'
import {chat} from '#/lexicons'
import {STALE} from '..'
import {createQueryKey} from '../util'

const chatActorStatusQueryKey = () =>
  createQueryKey('chat-actor-status', {}, {persistedVersion: 1})

export function useChatActorStatusQuery() {
  const client = useChatClient()
  const {hasSession, isSessionReady} = useSession()

  return useQuery({
    gcTime: STALE.INFINITY,
    staleTime: STALE.SECONDS.FIFTEEN,
    queryKey: chatActorStatusQueryKey(),
    queryFn: async () => {
      return await client.call(chat.bsky.actor.getStatus)
    },
    // Chat is a deferred surface: no request, and therefore no error, while it
    // is off. `isSessionReady` keeps it off the logged-out client at cold start.
    enabled:
      hasSession && isSessionReady && isChapchapSurfaceEnabled('messages'),
  })
}
