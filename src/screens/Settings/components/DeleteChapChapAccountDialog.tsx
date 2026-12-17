import {useState} from 'react'
import {TextInput, View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {deleteMyAccount} from '#/chapchap-engine/auth-client'
import {atoms as a, useTheme} from '#/alf'
import {Button, ButtonText} from '#/components/Button'
import * as Dialog from '#/components/Dialog'
import {Text} from '#/components/Typography'
import {useSession, useSessionApi} from '#/state/session'

export function DeleteChapChapAccountDialog({
  control,
}: {
  control: Dialog.DialogControlProps
}) {
  const {t: l} = useLingui()
  const t = useTheme()
  const {currentAccount} = useSession()
  const {removeAccount} = useSessionApi()
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState('')
  const [isProcessing, setIsProcessing] = useState(false)
  const handle = currentAccount?.handle ?? ''
  const matchesHandle =
    confirmation.trim().replace(/^@/, '').toLowerCase() ===
    handle.replace(/^@/, '').toLowerCase()

  const onDelete = async () => {
    if (!currentAccount?.accessJwt) {
      setError(l`Your session has expired. Sign in again and retry.`)
      return
    }
    setIsProcessing(true)
    setError('')
    try {
      await deleteMyAccount(currentAccount.accessJwt)
      control.close(() => removeAccount(currentAccount))
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : l`Unable to delete your account. Please try again.`,
      )
      setIsProcessing(false)
    }
  }

  return (
    <Dialog.Outer control={control} preventDismiss={isProcessing}>
      <Dialog.ScrollableInner label={l`Delete account`}>
        <View style={[a.gap_lg]}>
          <View style={[a.gap_sm]}>
            <Text style={[a.font_bold, a.text_2xl]}>
              <Trans>Delete your account?</Trans>
            </Text>
            <Text style={[a.text_md, a.leading_snug]}>
              <Trans>
                This permanently deletes your ChapChap account and its profile,
                posts, follows, notifications, and other account data. This
                cannot be undone.
              </Trans>
            </Text>
            <Text style={[a.text_md, a.font_semi_bold]}>
              <Trans>Type @{handle} to confirm.</Trans>
            </Text>
          </View>
          <TextInput
            testID="deleteAccountHandleConfirmation"
            accessibilityLabel={l`Type your handle to confirm account deletion`}
            value={confirmation}
            onChangeText={value => {
              setConfirmation(value)
              setError('')
            }}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!isProcessing}
            style={[
              a.w_full,
              a.px_md,
              a.py_md,
              a.rounded_md,
              t.atoms.bg,
              t.atoms.text,
              {borderWidth: 1, borderColor: t.palette.contrast_200},
            ]}
          />
          {error ? (
            <Text
              accessibilityRole="alert"
              style={[{color: t.palette.negative_500}]}>
              {error}
            </Text>
          ) : null}
          <View style={[a.gap_sm]}>
            <Button
              testID="confirmDeleteChapChapAccountButton"
              label={l`Permanently delete account`}
              color="negative"
              disabled={!matchesHandle || isProcessing}
              onPress={() => void onDelete()}>
              <ButtonText>
                {isProcessing ? l`Deleting…` : l`Permanently delete account`}
              </ButtonText>
            </Button>
            <Button
              label={l`Cancel`}
              color="secondary"
              disabled={isProcessing}
              onPress={() => control.close()}>
              <ButtonText>
                <Trans>Cancel</Trans>
              </ButtonText>
            </Button>
          </View>
        </View>
      </Dialog.ScrollableInner>
    </Dialog.Outer>
  )
}
