import {useQuery} from '@tanstack/react-query'

import {STALE} from '#/state/queries'
import {useAppviewClient} from '#/state/session'
import {
  CHAPCHAP_DEFERRED_FEATURES_OFF,
  CHAPCHAP_OPTIONAL_INTEGRATIONS_OFF,
} from '#/env'
import {app} from '#/lexicons'

type ServiceConfig = {
  checkEmailConfirmed: boolean
  topicsEnabled: boolean
  liveNow: {
    did: string
    domains: string[]
  }[]
}

const DEFAULT_SERVICE_CONFIG: ServiceConfig = {
  // Fail closed when the optional server config endpoint is unavailable.
  checkEmailConfirmed: true,
  topicsEnabled: false,
  liveNow: [],
}

/**
 * Module scope because React Compiler cannot lower a `??` inside a `try`, and
 * `data` only exists once the request in that `try` resolves.
 */
function toServiceConfig(data: {
  checkEmailConfirmed?: boolean
  liveNow?: ServiceConfig['liveNow']
}): ServiceConfig {
  return {
    checkEmailConfirmed: data.checkEmailConfirmed ?? true,
    // @ts-expect-error not included in the lexicon atm
    topicsEnabled: Boolean(data.topicsEnabled),
    liveNow: data.liveNow ?? [],
  }
}

export function useServiceConfigQuery() {
  const client = useAppviewClient()
  return useQuery<ServiceConfig>({
    enabled:
      !CHAPCHAP_DEFERRED_FEATURES_OFF && !CHAPCHAP_OPTIONAL_INTEGRATIONS_OFF,
    initialData:
      CHAPCHAP_DEFERRED_FEATURES_OFF || CHAPCHAP_OPTIONAL_INTEGRATIONS_OFF
        ? DEFAULT_SERVICE_CONFIG
        : undefined,
    refetchOnWindowFocus: true,
    staleTime: STALE.MINUTES.FIVE,
    queryKey: ['service-config'],
    queryFn: async () => {
      try {
        const data = await client.call(app.bsky.unspecced.getConfig)
        return toServiceConfig(data)
      } catch (e) {
        return DEFAULT_SERVICE_CONFIG
      }
    },
  })
}
