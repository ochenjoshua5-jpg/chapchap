import {useEffect, useState} from 'react'
import {ActivityIndicator, View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {atoms as a, useTheme, web} from '#/alf'
import {Admonition} from '#/components/Admonition'
import {Button, ButtonText} from '#/components/Button'
import * as Dialog from '#/components/Dialog'
import * as TextField from '#/components/forms/TextField'
import {Text} from '#/components/Typography'
import {listSchools} from '#/chapchap-engine/auth-client'

type School = {id: string; name: string; handle_suffix: string}

/**
 * ChapChap fork of the hosting-provider dialog. Instead of choosing a PDS URL,
 * the user chooses their school. The access code is entered once, in the form
 * itself - the dialog only decides the handle suffix.
 */
export function SchoolPickerDialog({
  control,
  currentSchool,
  onSelect,
}: {
  control: Dialog.DialogOuterProps['control']
  currentSchool: School | null
  onSelect: (school: School) => void
}) {
  return (
    <Dialog.Outer control={control} nativeOptions={{preventExpansion: true}}>
      <Dialog.Handle />
      <DialogInner currentSchool={currentSchool} onSelect={onSelect} />
      <Dialog.Close />
    </Dialog.Outer>
  )
}

function DialogInner({
  currentSchool,
  onSelect,
}: {
  currentSchool: School | null
  onSelect: (school: School) => void
}) {
  const control = Dialog.useDialogContext()
  const {t: l} = useLingui()
  const t = useTheme()
  const [schools, setSchools] = useState<School[]>([])
  const [selectedSchool, setSelectedSchool] = useState<School | null>(
    currentSchool ?? null,
  )
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let mounted = true
    listSchools()
      .then(next => {
        if (!mounted) return
        setSchools(next)
        if (!currentSchool && next[0]) setSelectedSchool(next[0])
      })
      .catch(err => {
        if (!mounted) return
        setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!mounted) return
        setLoading(false)
      })
    return () => {
      mounted = false
    }
  }, [currentSchool])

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
            Pick your school. Your username will use its handle suffix. Your
            school can give you the access code.
          </Trans>
        </Text>

        <TextField.LabelText nativeID="school-list-label">
          <Trans>School</Trans>
        </TextField.LabelText>
        <View style={[a.gap_xs, {minHeight: 56}]}>
          {loading ? (
            <View style={[a.py_lg, a.align_center]}>
              <ActivityIndicator color={t.palette.primary_500} />
            </View>
          ) : schools.length === 0 ? (
            <Text style={[a.text_sm, t.atoms.text_contrast_medium, a.py_md]}>
              <Trans>
                No schools are available right now. Try again later.
              </Trans>
            </Text>
          ) : (
            schools.map(school => (
              <Button
                key={school.id}
                testID={`schoolButton_${school.name}`}
                variant={selectedSchool?.id === school.id ? 'solid' : 'ghost'}
                color={
                  selectedSchool?.id === school.id ? 'primary' : 'secondary'
                }
                size="small"
                onPress={() => setSelectedSchool(school)}
                label={school.name}>
                <ButtonText>{school.name}</ButtonText>
              </Button>
            ))
          )}
        </View>

        <View style={a.py_xs}>
          <Button
            testID="doneBtn"
            color="primary"
            size="large"
            disabled={!selectedSchool}
            onPress={() => {
              if (selectedSchool) onSelect(selectedSchool)
              control.close()
            }}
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
