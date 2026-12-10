import {useCallback, useMemo} from 'react'
import {View} from 'react-native'
import {useLingui} from '@lingui/react/macro'
import {useQuery} from '@tanstack/react-query'

import {app} from '#/lexicons'
import {STALE} from '#/state/queries'
import {useAppviewClient, useSession} from '#/state/session'
import {atoms as a, useTheme} from '#/alf'
import {Text} from '#/components/Typography'

/**
 * People in my school, for the Explore tab.
 *
 * Two questions, one endpoint: `app.bsky.actor.searchActors` already scopes to
 * the caller's school, matches handle and display name case-insensitively, and
 * returns each profile's `viewer.following`. With an empty query it returns the
 * whole school, which is exactly the pool to suggest follows from — so the
 * screen filters `viewer.following` out instead of a second endpoint existing
 * only for suggestions.
 */
export const schoolPeopleQueryKey = (query: string) => [
  'chapchap-school-people',
  query.trim().toLowerCase(),
]

export function useSchoolPeopleQuery(query: string, {limit = 25} = {}) {
  const client = useAppviewClient()
  return useQuery({
    queryKey: schoolPeopleQueryKey(query),
    staleTime: STALE.MINUTES.ONE,
    queryFn: async () =>
      await client.call(app.bsky.actor.searchActors, {
        q: query,
        limit,
      }),
  })
}

/** People at my school I do not follow yet (and who are not me). */
export function useSuggestedFollowsQuery() {
  const {currentAccount} = useSession()
  const query = useSchoolPeopleQuery('', {limit: 50})
  const data = useMemo(() => {
    const me = currentAccount?.did
    const actors = query.data?.actors ?? []
    return actors.filter(actor => {
      if (actor.did === me) return false
      if (actor.viewer?.following) return false
      if (actor.viewer?.blockedBy || actor.viewer?.blocking) return false
      return true
    })
  }, [query.data, currentAccount?.did])
  return {...query, suggestions: data}
}

/**
 * Section heading used by both people lists. Kept here so the Explore screen and
 * the search results screen cannot drift apart in spacing or type.
 */
export function SectionHeading({children}: {children: React.ReactNode}) {
  const t = useTheme()
  return (
    <View style={[a.px_xl, a.pt_2xl, a.pb_sm]}>
      <Text style={[a.text_md, a.font_semi_bold, t.atoms.text_contrast_medium]}>
        {children}
      </Text>
    </View>
  )
}

/** Copy for a people list that came back empty, without blaming the reader. */
export function usePeopleEmptyCopy() {
  const {t: l} = useLingui()
  const noResults = useCallback(
    () => l`Nobody in your school matches that name.`,
    [l],
  )
  const nobodyYet = useCallback(() => l`No one else is here yet.`, [l])
  return {noResults, nobodyYet}
}
