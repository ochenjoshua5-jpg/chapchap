import {msg} from '@lingui/core/macro'
import {useLingui} from '@lingui/react'
import {Trans} from '@lingui/react/macro'

import {
  type CommonNavigatorParams,
  type NativeStackScreenProps,
} from '#/lib/routes/types'
import {LegalPage, LegalSection} from './LegalPage'

type Props = NativeStackScreenProps<CommonNavigatorParams, 'PrivacyPolicy'>
export const PrivacyPolicyScreen = (_props: Props) => {
  const {_} = useLingui()

  return (
    <LegalPage title={_(msg`Privacy Policy`)}>
      <LegalSection title={<Trans>Information used in ChapChap</Trans>}>
        <Trans>
          ChapChap uses the email address and school information supplied when
          an account is created, together with the account handle and profile
          details. If you use the app to post, it also stores your posts,
          replies, and images so they can be shown in your school community.
        </Trans>
      </LegalSection>

      <LegalSection title={<Trans>Who can see school content</Trans>}>
        <Trans>
          School content is intended to be visible only to pupils assigned to
          the same school. A pupil at a different school should not be able to
          view that school's posts or profile content. Designated school
          moderators can review reports submitted within their school. Do not
          use ChapChap to share information that should not be seen by your
          school community or its moderators.
        </Trans>
      </LegalSection>

      <LegalSection title={<Trans>Moderation and reporting</Trans>}>
        <Trans>
          Use the report control on a post or profile to raise a concern.
          Reports are available to the authorised moderators assigned to that
          school so they can review and respond under the school's procedures.
        </Trans>
      </LegalSection>

      <LegalSection title={<Trans>Deleting an account</Trans>}>
        <Trans>
          To delete your ChapChap account, open Settings, choose Account, and
          use Delete account. The confirmation asks you to type your handle.
          When account deletion completes, the app signs you out. Account
          deletion removes the account's posts, likes, and reposts as provided
          by the app's deletion process.
        </Trans>
      </LegalSection>

      <LegalSection title={<Trans>Parents, guardians, and schools</Trans>}>
        <Trans>
          The school and each pupil's parent or guardian should review how the
          app will be used, what supervision is appropriate, and what
          permissions may be needed before pupils use it. This draft does not
          decide those responsibilities or replace the school's own safeguarding
          procedures.
        </Trans>
      </LegalSection>
    </LegalPage>
  )
}
