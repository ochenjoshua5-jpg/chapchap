import {type ReactNode} from 'react'
import {View} from 'react-native'
import {Trans} from '@lingui/react/macro'

import {CONTACT_EMAIL, CONTACT_EMAIL_IS_PLACEHOLDER} from '#/env/common'
import {atoms as a} from '#/alf'
import * as Layout from '#/components/Layout'
import {usePalette} from '#/lib/hooks/usePalette'
import {s} from '#/lib/styles'
import {Text} from '#/view/com/util/text/Text'
import {ScrollView} from '#/view/com/util/Views'
import {ViewHeader} from '../com/util/ViewHeader'

export function LegalPage({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  const pal = usePalette('default')

  return (
    <Layout.Screen>
      <ViewHeader title={title} />
      <ScrollView style={[s.hContentRegion, pal.view]}>
        <View style={[s.p20, a.gap_lg]}>
          <Text style={[pal.text, a.font_bold]}>
            <Trans>
              DRAFT - to be reviewed by the school and a lawyer before launch
            </Trans>
          </Text>
          {children}
          <View style={[a.gap_sm]}>
            <Text style={pal.text}>
              <Trans>Contact email: {CONTACT_EMAIL}</Trans>
            </Text>
            {CONTACT_EMAIL_IS_PLACEHOLDER && (
              <Text style={pal.text}>
                <Trans>
                  PLACEHOLDER ONLY: Set EXPO_PUBLIC_CONTACT_EMAIL to a
                  school-controlled contact address before launch.
                </Trans>
              </Text>
            )}
          </View>
        </View>
        <View style={s.footerSpacer} />
      </ScrollView>
    </Layout.Screen>
  )
}

export function LegalSection({
  title,
  children,
}: {
  title: ReactNode
  children: ReactNode
}) {
  const pal = usePalette('default')
  return (
    <View style={[a.gap_sm]}>
      <Text type="lg-bold" style={pal.text}>
        {title}
      </Text>
      <Text style={pal.text}>{children}</Text>
    </View>
  )
}
