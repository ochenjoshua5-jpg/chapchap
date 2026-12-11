import {useQuery} from '@tanstack/react-query'

import {getPublicAppviewClient} from '#/state/session/clients'
import {com} from '#/lexicons'

const RQKEY_ROOT = 'service'
export const RQKEY = (serviceUrl: string) => [RQKEY_ROOT, serviceUrl]

export function useServiceQuery(serviceUrl: string) {
  return useQuery({
    queryKey: RQKEY(serviceUrl),
    queryFn: async () => {
      if (serviceUrl !== (process.env.EXPO_PUBLIC_SUPABASE_URL ?? '')) {
        throw new Error(
          'ChapChap only supports its configured Supabase backend',
        )
      }
      return await getPublicAppviewClient().call(
        com.atproto.server.describeServer,
      )
    },
    enabled:
      isValidUrl(serviceUrl) &&
      serviceUrl === (process.env.EXPO_PUBLIC_SUPABASE_URL ?? ''),
  })
}

function isValidUrl(url: string) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const urlp = new URL(url)
    return true
  } catch {
    return false
  }
}
