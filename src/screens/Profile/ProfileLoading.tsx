import {SafeAreaView} from 'react-native-safe-area-context'

import {atoms as a} from '#/alf'
import {Loader} from '#/components/Loader'

/**
 * A disabled profile query remains pending until its DID dependency resolves;
 * that state is not itself a reason to keep the screen loading.
 */
export function shouldShowProfileLoading({
  isDidPending,
  resolvedDid,
  isProfilePending,
}: {
  isDidPending: boolean
  resolvedDid?: string
  isProfilePending: boolean
}): boolean {
  return isDidPending || (!!resolvedDid && isProfilePending)
}

/** Full-screen loading state while a profile handle or profile is resolving. */
export function ProfileLoading() {
  return (
    <SafeAreaView
      testID="profileLoadingScreen"
      style={[a.flex_1, a.align_center, a.justify_center]}>
      <Loader size="lg" />
    </SafeAreaView>
  )
}
