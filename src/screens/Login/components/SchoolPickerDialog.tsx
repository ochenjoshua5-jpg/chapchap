import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'
import {View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {listSchools} from '#/chapchap-engine/auth-client'
import {atoms as a, useTheme, web} from '#/alf'
import {Admonition} from '#/components/Admonition'
import {Button, ButtonText} from '#/components/Button'
import * as Dialog from '#/components/Dialog'
import {useDialogControl} from '#/components/Dialog'
import * as TextField from '#/components/forms/TextField'
import {Text} from '#/components/Typography'

/**
 * ChapChap fork of the hosting-provider dialog. Instead of choosing a PDS URL,
 * the user chooses a school and enters the school access code issued by a
 * trusted administrator. Data and text only; layout follows the existing
 * HostingProviderDialog pattern.
 */
export function SchoolPickerDialog({
  control,
  currentSchool,
  currentCode,
  onSelect,
}: {
  control: Dialog.DialogOuterProps['control']
  currentSchool: {id: string; name: string; handle_suffix: string} | null
  currentCode: string
  onSelect: (
    selection: {
      school: {id: string; name: string; handle_suffix: string}
      code: string
    } | null,
  ) => void
}) {
  const {t: l} = useLingui()
  const formRef = useRef<DialogInnerRef>(null)

  const onClose = useCallback(() => {
    const result = formRef.current?.getFormState()
    onSelect(result ?? null)
  }, [onSelect])

  return (
    <Dialog.Outer
      control={control}
      onClose={onClose}
      nativeOptions={{preventExpansion: true}}>
      <Dialog.Handle />
      <DialogInner
        formRef={formRef}
        currentSchool={currentSchool}
        currentCode={currentCode}
      />
      <Dialog.Close />
    </Dialog.Outer>
  )
}

type DialogInnerRef = {
  getFormState: () => {
    school: {id: string; name: string; handle_suffix: string}
    code: string
  } | null
}

function DialogInner({
  formRef,
  currentSchool,
  currentCode,
}: {
  formRef: React.Ref<DialogInnerRef>
  currentSchool: {id: string; name: string; handle_suffix: string} | null
  currentCode: string
}) {
  const control = Dialog.useDialogContext()
  const {t: l} = useLingui()
  const t = useTheme()
  const [schools, setSchools] = useState<
    {id: string; name: string; handle_suffix: string}[]
  >([])
  const [selectedSchool, setSelectedSchool] = useState<{
    id: string
    name: string
    handle_suffix: string
  } | null>(currentSchool ?? null)
  const [code, setCode] = useState(currentCode)
  const [error, setError] = useState('')

  useEffect(() => {
    let mounted = true
    listSchools()
      .then(next => {
        if (!mounted) return
        setSchools(next)
        if (!selectedSchool && next[0]) setSelectedSchool(next[0])
      })
      .catch(err => {
        if (!mounted) return
        setError(String(err))
      })
    return () => {
      mounted = false
    }
  }, [selectedSchool])

  useImperativeHandle(
    formRef,
    () => ({
      getFormState: () => {
        if (!selectedSchool || !code.trim()) return null
        return {school: selectedSchool, code: code.trim()}
      },
    }),
    [selectedSchool, code],
  )

  if (error) {
    return (
      <Dialog.ScrollableInner
        accessibilityDescribedBy="dialog-description"
        accessibilityLabelledBy="dialog-title">
        <Admonition type="error">{error}</Admonition>
        <View style={a.py_xs}>
          <Button
            testID="doneBtn"
            color="primary"
            size="large"
            onPress={() => control.close()}
            label={l`Done`}>
            <ButtonText>
              <Trans>Done</Trans>
            </ButtonText>
          </Button>
        </View>
      </Dialog.ScrollableInner>
    )
  }

  return (
    <Dialog.ScrollableInner
      accessibilityDescribedBy="dialog-description"
      accessibilityLabelledBy="dialog-title"
      style={web([{maxWidth: 420, borderRadius: 36}])}>
      <View style={[a.relative, a.gap_md, a.w_full]}>
        <Text
          nativeID="dialog-title"
          style={[a.text_2xl, a.font_bold, a.pr_5xl]}>
          <Trans>Choose your school</Trans>
        </Text>
        <Text
          nativeID="dialog-description"
          style={[t.atoms.text_contrast_medium, a.text_sm, a.leading_snug]}>
          <Trans>
            Select your school and enter the access code issued by your school
            administrator.
          </Trans>
        </Text>

        <TextField.LabelText nativeID="school-list-label">
          <Trans>School</Trans>
        </TextField.LabelText>
        <View style={a.gap_xs}>
          {schools.map(school => (
            <Button
              key={school.id}
              testID={`schoolButton_${school.name}`}
              variant={selectedSchool?.id === school.id ? 'solid' : 'ghost'}
              color={selectedSchool?.id === school.id ? 'primary' : 'secondary'}
              size="small"
              onPress={() => setSelectedSchool(school)}
              label={school.name}>
              <ButtonText>{school.name}</ButtonText>
            </Button>
          ))}
        </View>

        <TextField.LabelText nativeID="access-code-label">
          <Trans>Access code</Trans>
        </TextField.LabelText>
        <TextField.Root>
          <Dialog.Input
            testID="accessCodeInput"
            value={code}
            onChangeText={setCode}
            label="school access code"
            accessibilityLabelledBy="access-code-label"
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            placeholder="••••••"
          />
        </TextField.Root>

        <View style={a.py_xs}>
          <Button
            testID="doneBtn"
            color="primary"
            size="large"
            disabled={!selectedSchool || !code.trim()}
            onPress={() => control.close()}
            label={l`Done`}>
            <ButtonText>
              <Trans>Done</Trans>
            </ButtonText>
          </Button>
        </View>
      </View>
    </Dialog.ScrollableInner>
  )
}
