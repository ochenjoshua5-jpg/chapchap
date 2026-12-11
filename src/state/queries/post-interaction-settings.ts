import {setPostInteractionSettings} from '@bsky/sdk'
import {useMutation, useQueryClient} from '@tanstack/react-query'

import {UnsupportedFeatureError} from '#/lib/errors'
import {preferencesQueryKey} from '#/state/queries/preferences'
import {usePdsClient} from '#/state/session'
import {CHAPCHAP_DEFERRED_FEATURES_OFF} from '#/env'
import {type app} from '#/lexicons'

export function usePostInteractionSettingsMutation({
  onError,
  onSettled,
}: {
  onError?: (error: Error) => void
  onSettled?: () => void
} = {}) {
  const qc = useQueryClient()
  const client = usePdsClient()
  return useMutation({
    async mutationFn(props: app.bsky.actor.defs.PostInteractionSettingsPref) {
      if (CHAPCHAP_DEFERRED_FEATURES_OFF) {
        throw new UnsupportedFeatureError('post interaction settings')
      }
      await client.call(setPostInteractionSettings, props)
    },
    async onSuccess() {
      await qc.invalidateQueries({
        queryKey: preferencesQueryKey,
      })
    },
    onError,
    onSettled,
  })
}
