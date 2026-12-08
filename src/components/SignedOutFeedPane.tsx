import {View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {useLoggedOutViewControls} from '#/state/shell/logged-out'
import {Logo} from '#/view/icons/Logo'
import {Logotype} from '#/view/icons/Logotype'
import {atoms as a, useBreakpoints, useTheme, web} from '#/alf'
import {Button, ButtonIcon, ButtonText} from '#/components/Button'
import {ArrowRight_Stroke2_Corner0_Rounded as ArrowRightIcon} from '#/components/icons/Arrow'
import {Text} from '#/components/Typography'

/**
 * What a signed-out visitor sees in place of the Home feed.
 *
 * The ChapChap engine serves every feed from a session, and the logged-out
 * client no longer sends data XRPC at all (see `createChapChapPublicAgent`), so
 * mounting a feed here could only ever render an error. This pane replaces it
 * with the two things a signed-out visitor can actually do.
 *
 * Both buttons use the existing logged-out flow (`requestSwitchToAccount`), the
 * same one the welcome sheet and the sign-in dialog use, so they land on the
 * Supabase sign-in / signup forms.
 */
export function SignedOutFeedPane() {
  const {t: l} = useLingui()
  const t = useTheme()
  const {gtMobile} = useBreakpoints()
  const {requestSwitchToAccount} = useLoggedOutViewControls()

  return (
    <View
      testID="signedOutFeedPane"
      style={[
        a.flex_1,
        a.align_center,
        a.justify_center,
        a.px_xl,
        a.py_5xl,
        a.gap_lg,
      ]}>
      <View style={[a.flex_row, a.align_center, a.gap_sm]}>
        <Logo allowVariants={false} width={30} />
        <Logotype width={104} fill={t.atoms.text.color} />
      </View>

      <View style={[a.align_center, a.gap_xs, {maxWidth: 420}]}>
        <Text
          style={[
            gtMobile ? a.text_2xl : a.text_xl,
            a.font_semi_bold,
            a.text_center,
            t.atoms.text,
          ]}>
          <Trans>Sign in to see your feed</Trans>
        </Text>
        <Text
          style={[
            a.text_md,
            a.text_center,
            a.leading_snug,
            t.atoms.text_contrast_medium,
          ]}>
          <Trans>
            ChapChap shows posts from your school and the people you follow once
            you have an account.
          </Trans>
        </Text>
      </View>

      <View
        style={[
          a.gap_md,
          a.align_center,
          web({width: '100%', maxWidth: 320}),
          {minWidth: 260},
        ]}>
        <Button
          testID="signedOutFeedPaneSignIn"
          variant="solid"
          color="primary"
          size="large"
          style={a.w_full}
          onPress={() => requestSwitchToAccount({requestedAccount: 'existing'})}
          label={l`Sign in`}>
          <ButtonText>
            <Trans>Sign in</Trans>
          </ButtonText>
          <ButtonIcon icon={ArrowRightIcon} />
        </Button>

        <Button
          testID="signedOutFeedPaneCreateAccount"
          variant="solid"
          color="secondary"
          size="large"
          style={a.w_full}
          onPress={() => requestSwitchToAccount({requestedAccount: 'new'})}
          label={l`Create account`}>
          <ButtonText>
            <Trans>Create account</Trans>
          </ButtonText>
        </Button>
      </View>
    </View>
  )
}
