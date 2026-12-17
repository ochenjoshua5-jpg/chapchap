import {msg} from '@lingui/core/macro'
import {useLingui} from '@lingui/react'
import {Trans} from '@lingui/react/macro'

import {CONTACT_EMAIL, CONTACT_EMAIL_IS_PLACEHOLDER} from '#/env/common'
import {
  type CommonNavigatorParams,
  type NativeStackScreenProps,
} from '#/lib/routes/types'
import {s} from '#/lib/styles'
import {usePalette} from '#/lib/hooks/usePalette'
import {Text} from '#/view/com/util/text/Text'
import {ViewHeader} from '#/view/com/util/ViewHeader'
import {CenteredView} from '#/view/com/util/Views'
import * as Layout from '#/components/Layout'

type Props = NativeStackScreenProps<CommonNavigatorParams, 'Support'>
export const SupportScreen = (_props: Props) => {
  const pal = usePalette('default')
  const {_} = useLingui()

  return (
    <Layout.Screen>
      <ViewHeader title={_(msg`Support`)} />
      <CenteredView>
        <Text type="title-xl" style={[pal.text, s.p20, s.pb5]}>
          <Trans>Support</Trans>
        </Text>
        <Text style={[pal.text, s.p20]}>
          <Trans>For help, contact: {CONTACT_EMAIL}</Trans>
        </Text>
        {CONTACT_EMAIL_IS_PLACEHOLDER && (
          <Text style={[pal.text, s.p20]}>
            <Trans>
              PLACEHOLDER: Configure EXPO_PUBLIC_CONTACT_EMAIL with a
              school-controlled contact address before launch.
            </Trans>
          </Text>
        )}
      </CenteredView>
    </Layout.Screen>
  )
}
