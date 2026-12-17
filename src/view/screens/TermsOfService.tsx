import {msg} from '@lingui/core/macro'
import {useLingui} from '@lingui/react'
import {Trans} from '@lingui/react/macro'

import {
  type CommonNavigatorParams,
  type NativeStackScreenProps,
} from '#/lib/routes/types'
import {LegalPage, LegalSection} from './LegalPage'

type Props = NativeStackScreenProps<CommonNavigatorParams, 'TermsOfService'>
export const TermsOfServiceScreen = (_props: Props) => {
  const {_} = useLingui()

  return (
    <LegalPage title={_(msg`Terms of Service`)}>
      <LegalSection title={<Trans>Using ChapChap at school</Trans>}>
        <Trans>
          ChapChap is intended for school communities. Use it in the way your
          school has explained, follow the Community Guidelines, and ask a
          trusted adult or school moderator if you are unsure whether something
          is appropriate to share.
        </Trans>
      </LegalSection>

      <LegalSection title={<Trans>Accounts and school access</Trans>}>
        <Trans>
          Use your own account and keep your sign-in details and any school
          access code private. Do not use another pupil's account or share a
          school access code publicly. Ask your school for help if you cannot
          access your account.
        </Trans>
      </LegalSection>

      <LegalSection title={<Trans>Posts, replies, and images</Trans>}>
        <Trans>
          You are responsible for what you choose to post from your account.
          Share only text and images that are appropriate for your school
          community and that you have permission to share. School content is
          intended to be visible only within the pupil's school.
        </Trans>
      </LegalSection>

      <LegalSection title={<Trans>Reports and moderation</Trans>}>
        <Trans>
          Pupils can report posts or profiles. Authorised school moderators may
          review reports for their school and take action using the school's
          procedures. This draft does not promise a particular moderation
          outcome or response time.
        </Trans>
      </LegalSection>

      <LegalSection title={<Trans>Account deletion</Trans>}>
        <Trans>
          You can start deletion in Settings, under Account, by choosing Delete
          account and confirming your handle. Deletion applies to the signed-in
          ChapChap account; it does not delete accounts you may have with other
          services.
        </Trans>
      </LegalSection>

      <LegalSection title={<Trans>School and family review</Trans>}>
        <Trans>
          The school and each pupil's parent or guardian should agree how
          accounts, supervision, acceptable use, and any required permissions
          will be handled before launch. These details must be reviewed by the
          school and a lawyer; this draft does not create or decide legal
          responsibilities.
        </Trans>
      </LegalSection>
    </LegalPage>
  )
}
