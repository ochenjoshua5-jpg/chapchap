import {msg} from '@lingui/core/macro'
import {useLingui} from '@lingui/react'
import {Trans} from '@lingui/react/macro'

import {
  type CommonNavigatorParams,
  type NativeStackScreenProps,
} from '#/lib/routes/types'
import {LegalPage, LegalSection} from './LegalPage'

type Props = NativeStackScreenProps<
  CommonNavigatorParams,
  'CommunityGuidelines'
>
export const CommunityGuidelinesScreen = (_props: Props) => {
  const {_} = useLingui()

  return (
    <LegalPage title={_(msg`Community Guidelines`)}>
      <LegalSection title={<Trans>Be respectful</Trans>}>
        <Trans>
          Treat pupils and staff with care. Do not bully, threaten, harass,
          impersonate, or target someone because of who they are. Disagreement
          is okay; abuse is not.
        </Trans>
      </LegalSection>

      <LegalSection title={<Trans>Protect privacy and safety</Trans>}>
        <Trans>
          School posts are intended to be visible only within your school. Share
          as if other pupils, staff, and authorised moderators at your school
          may see them. Do not post another person's private information,
          passwords, school access codes, or contact details without permission.
          Do not pressure anyone to move a conversation somewhere private or to
          share something they do not want to share.
        </Trans>
      </LegalSection>

      <LegalSection title={<Trans>Share images thoughtfully</Trans>}>
        <Trans>
          Share images only when you have permission and when they are suitable
          for your school community. Do not post an image that humiliates,
          exposes, or puts another person at risk. Ask a trusted adult if you
          are uncertain.
        </Trans>
      </LegalSection>

      <LegalSection title={<Trans>Report concerns</Trans>}>
        <Trans>
          Use the report control on a post or profile that concerns you.
          Authorised moderators assigned to the school can review reports from
          that school. For an urgent safety concern, contact a trusted adult or
          follow your school's safeguarding process rather than relying only on
          an in-app report.
        </Trans>
      </LegalSection>

      <LegalSection title={<Trans>Moderation and account deletion</Trans>}>
        <Trans>
          School moderators handle reports under the school's procedures. Pupils
          can start account deletion in Settings, under Account, by choosing
          Delete account and confirming their handle.
        </Trans>
      </LegalSection>

      <LegalSection title={<Trans>Parents, guardians, and schools</Trans>}>
        <Trans>
          The school and each pupil's parent or guardian should review these
          guidelines, agree how pupils will be supervised, and make sure pupils
          know how to get help before launch.
        </Trans>
      </LegalSection>
    </LegalPage>
  )
}
