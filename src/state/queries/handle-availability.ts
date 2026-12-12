import {useQuery} from '@tanstack/react-query'

import {useDebouncedValue} from '#/lib/hooks/useDebouncedValue'
import {createFullHandle} from '#/lib/strings/handles'
import {useAnalytics} from '#/analytics'

export const RQKEY_handleAvailability = (
  handle: string,
  domain: string,
  serviceDid: string,
) => ['handle-availability', {handle, domain, serviceDid}]

export function useHandleAvailabilityQuery(
  {
    username,
    serviceDomain,
    serviceDid,
    enabled,
    birthDate,
    email,
  }: {
    username: string
    serviceDomain: string
    serviceDid: string
    enabled: boolean
    birthDate?: string
    email?: string
  },
  debounceDelayMs = 500,
) {
  const ax = useAnalytics()
  const name = username.trim()
  const debouncedHandle = useDebouncedValue(name, debounceDelayMs)

  return {
    debouncedUsername: debouncedHandle,
    enabled: enabled && name === debouncedHandle,
    query: useQuery({
      enabled: enabled && name === debouncedHandle,
      queryKey: RQKEY_handleAvailability(
        debouncedHandle,
        serviceDomain,
        serviceDid,
      ),
      queryFn: async () => {
        const handle = createFullHandle(name, serviceDomain)
        const res = await checkHandleAvailability(handle, serviceDid, {
          email,
          birthDate,
        })
        if (res.available) {
          ax.metric('signup:handleAvailable', {typeahead: true})
        } else {
          ax.metric('signup:handleTaken', {typeahead: true})
        }
        return res
      },
    }),
  }
}

export async function checkHandleAvailability(
  handle: string,
  serviceDid: string,
  {
    email,
    birthDate,
  }: {
    email?: string
    birthDate?: string
  },
) {
  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY
  if (!supabaseUrl || !anonKey) {
    throw new Error('Supabase configuration is required')
  }
  const url = new URL('/rest/v1/chapchap_profiles', supabaseUrl)
  url.searchParams.set('select', 'id')
  url.searchParams.set('handle', `eq.${handle}`)
  url.searchParams.set('limit', '1')
  const response = await fetch(url, {
    headers: {apikey: anonKey, Authorization: `Bearer ${anonKey}`},
  })
  if (!response.ok) throw new Error('Could not check username availability')
  const matches = (await response.json()) as Array<{id: string}>
  /*
   * Shape the result like the lexicon's union so the UI can tell "available"
   * apart from "taken, here are alternatives" without a second request. This
   * backend offers no generated suggestions, so a taken handle carries an
   * empty list and the suggestions block simply does not render.
   */
  if (matches.length === 0) {
    return {available: true as const, suggestions: []}
  }
  return {available: false as const, suggestions: []}
}
