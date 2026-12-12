import {type DidString} from '@atproto/syntax'
import {useQuery} from '@tanstack/react-query'

import {isChapchapSurfaceEnabled} from '#/lib/chapchap-surfaces'
import {useChatClient, useSession} from '#/state/session'
import {chat} from '#/lexicons'
import {STALE} from '..'

const RQKEY_ROOT = 'convo-availability'
export const RQKEY = (did: string) => [RQKEY_ROOT, did]

export function useGetConvoAvailabilityQuery(
  did: string,
  {enabled = true}: {enabled?: boolean} = {},
) {
  const client = useChatClient()
  const {hasSession, isSessionReady} = useSession()

  return useQuery({
    queryKey: RQKEY(did),
    queryFn: async () => {
      return client.call(chat.bsky.convo.getConvoAvailability, {
        // callers pass an already-resolved actor did
        members: [did as DidString],
      })
    },
    staleTime: STALE.INFINITY,
    /*
     * Chat is a deferred surface, but the profile header renders the message
     * button (and therefore this hook) unconditionally. The prefetch is a silent
     * no-op while messages are off: it must never be able to put an error on a
     * non-chat screen, and against a project where the chat migrations are not
     * applied it answered 400 `RecipientNotFound` - a bare failure with nothing
     * to render.
     *
     * `isSessionReady` keeps it from firing against the logged-out client on
     * cold start, where it would come back 401 `AuthenticationRequired` and be
     * reported as "Sign in to continue".
     */
    enabled:
      enabled &&
      hasSession &&
      isSessionReady &&
      isChapchapSurfaceEnabled('messages'),
  })
}
