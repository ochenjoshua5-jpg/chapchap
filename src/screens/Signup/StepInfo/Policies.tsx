import {msg} from '@lingui/core/macro'
import {useLingui} from '@lingui/react'
import {Trans} from '@lingui/react/macro'

import {atoms as a, useTheme} from '#/alf'
import {InlineLinkText} from '#/components/Link'
import {Text} from '#/components/Typography'

export const Policies = () => {
  const t = useTheme()
  const {_} = useLingui()

  return (
    <Text style={[a.leading_snug, t.atoms.text_contrast_medium]}>
      <Trans>
        Read the draft{' '}
        <InlineLinkText
          label={_(msg`Read the draft Terms of Service`)}
          key="tos"
          to="/support/tos">
          Terms of Service
        </InlineLinkText>
        ,{' '}
        <InlineLinkText
          label={_(msg`Read the draft Privacy Policy`)}
          key="privacy"
          to="/support/privacy">
          Privacy Policy
        </InlineLinkText>
        , and{' '}
        <InlineLinkText
          label={_(msg`Read the draft Community Guidelines`)}
          key="guidelines"
          to="/support/community-guidelines">
          Community Guidelines
        </InlineLinkText>
        .
      </Trans>
    </Text>
  )
}
